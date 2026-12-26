"""Canonical mark changes followed by disposable index repair."""

from __future__ import annotations

import json
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import partial
from pathlib import PurePosixPath
from typing import TYPE_CHECKING, cast

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from boosty_downloader.domain.library import LibraryPostDetails, PostAccess, PostFilters
from boosty_downloader.domain.library_errors import (
    LibraryMarkConflictError,
    LibraryWriteError,
)
from boosty_downloader.domain.library_media import LibraryMediaItem
from boosty_downloader.domain.library_mutations import (
    BulkMarkProgress,
    PostMarkResult,
)
from boosty_downloader.domain.library_summary import (
    latest_media_added_at,
    summarize_post,
)
from boosty_downloader.domain.mark_transitions import (
    mark_favorite,
    mark_position,
    mark_seen,
)
from boosty_downloader.domain.stored_post import MediaKind, MediaStatus
from boosty_downloader.infrastructure.library._atomic_write import write_atomically
from boosty_downloader.infrastructure.library._index_models import IndexPost
from boosty_downloader.infrastructure.library._reader_authors import (
    has_author,
    read_author,
)
from boosty_downloader.infrastructure.library._reader_queries import (
    posts_query,
    read_post_location,
)
from boosty_downloader.infrastructure.library._reader_undo import SeenChange
from boosty_downloader.infrastructure.library._record_paths import check_containment
from boosty_downloader.infrastructure.library._viewer_json import (
    ViewerSnapshot,
    encode_viewer_record,
)
from boosty_downloader.infrastructure.library.author_records import (
    LockedPostCache,
    read_locked_posts,
)
from boosty_downloader.infrastructure.library.errors import InvalidPostRecordError
from boosty_downloader.infrastructure.library.index import IndexNotPreparedError
from boosty_downloader.infrastructure.library.index_sources import read_post_source
from boosty_downloader.infrastructure.library.post_marks import VIEWER_RECORD_FILENAME
from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2

if TYPE_CHECKING:
    from collections.abc import Callable, Generator, Mapping
    from pathlib import Path

    from sqlalchemy import Connection, Select

    from boosty_downloader.domain.library_marks import PostMarks
    from boosty_downloader.domain.library_media import MediaIdentity
    from boosty_downloader.domain.library_mutations import SeenSelectionResult
    from boosty_downloader.domain.stored_post import LockedPost, MediaEntry
    from boosty_downloader.infrastructure.library._reader_undo import SelectionHistory
    from boosty_downloader.infrastructure.library.index import (
        IndexWriteBatch,
        LibraryIndex,
    )
    from boosty_downloader.infrastructure.library.index_sources import PostSource

    _ReadLocked = Callable[[Path, str], Mapping[str, LockedPost]]


@dataclass(frozen=True, slots=True)
class _MarkTargets:
    post_ids: frozenset[str] | None
    filters: PostFilters = field(default_factory=PostFilters)


@dataclass(frozen=True, slots=True)
class _SelectedPost:
    author: str
    post_id: str
    folder: str


class _MissingMarkSourceError(RuntimeError):
    """A previously validated source disappeared during a mark update."""


def current_time() -> datetime:
    """Use UTC for canonical viewing times."""
    return datetime.now(timezone.utc)


@contextmanager
def writing_marks() -> Generator[None]:
    """Expose expected storage failures without turning programming errors into conflicts."""
    try:
        yield
    except (
        OSError,
        ValueError,
        _MissingMarkSourceError,
        IndexNotPreparedError,
        SQLAlchemyError,
        dbapi2.Error,
    ) as error:
        message = 'The library marks could not be saved'
        raise LibraryWriteError(message) from error


class JsonMarkMutations:
    """Mutate known saved folders; the reader serializes calls to this adapter."""

    def __init__(
        self,
        root: Path,
        index: LibraryIndex,
        clock: Callable[[], datetime],
        history: SelectionHistory,
    ) -> None:
        self._root = root
        self._index = index
        self._clock = clock
        self._history = history

    def set_seen(
        self, author: str, post_id: str, *, seen: bool
    ) -> PostMarkResult | None:
        source = self._post_change(
            author, post_id, partial(_seen, seen=seen, now=self._clock())
        )
        return self._result(author, source) if source is not None else None

    def set_favorite(
        self, author: str, post_id: str, *, favorite: bool
    ) -> PostMarkResult | None:
        source = self._post_change(
            author, post_id, lambda post: mark_favorite(post.marks, favorite=favorite)
        )
        return self._result(author, source) if source is not None else None

    def _post_change(
        self, author: str, post_id: str, transition: Callable[[PostSource], PostMarks]
    ) -> PostSource | None:
        source = self._source(author, post_id)
        if source is None:
            return None
        if source.post.overview.access is PostAccess.locked:
            message = 'Locked posts cannot change seen or favorite marks'
            raise LibraryMarkConflictError(message)
        return self._persist(source, transition(source))

    def set_position(
        self, author: str, identity: MediaIdentity, seconds: float, duration: float
    ) -> LibraryMediaItem | None:
        source = self._source(author, identity.post_id, missing_body_conflict=False)
        if source is None or source.post.record is None:
            return None
        entry = source.post.record.media.get(identity.media_id)
        if entry is None:
            return None
        if (
            entry.kind
            not in {MediaKind.boosty_video, MediaKind.external_video, MediaKind.audio}
            or entry.status is not MediaStatus.downloaded
        ):
            message = 'Only downloaded video or audio can save playback'
            raise LibraryMarkConflictError(message)
        marks = mark_position(
            source.marks, identity.media_id, seconds, duration, now=self._clock()
        )
        return _media_item(self._persist(source, marks), identity.media_id)

    def set_seen_many(
        self,
        author: str,
        filters: PostFilters,
        *,
        seen: bool,
        post_ids: frozenset[str] | None,
        progress: Callable[[BulkMarkProgress], None] | None,
    ) -> int | None:
        transition = partial(_seen, seen=seen, now=self._clock())
        targets = _MarkTargets(post_ids=post_ids, filters=filters)
        return self._mark_many(author, targets, transition, progress)

    def set_seen_selection(
        self,
        author: str,
        post_ids: frozenset[str],
        *,
        seen: bool,
        progress: Callable[[BulkMarkProgress], None] | None,
    ) -> SeenSelectionResult | None:
        changes: dict[str, SeenChange] = {}
        transition = partial(_seen, seen=seen, now=self._clock(), preserve_updated=True)
        targets = _MarkTargets(post_ids=post_ids)
        count = self._mark_many(author, targets, transition, progress, changes=changes)
        if count is None:
            return None
        return self._history.remember(author, changes)

    def undo_seen_selection(
        self,
        author: str,
        token: str,
        *,
        progress: Callable[[BulkMarkProgress], None] | None,
    ) -> int | None:
        with self._history.restoring(author, token) as undo:
            targets = _MarkTargets(post_ids=frozenset(undo.changes))
            return self._mark_many(author, targets, undo.restore, progress)

    def _mark_many(
        self,
        author: str,
        targets: _MarkTargets,
        transition: Callable[[PostSource], PostMarks],
        progress: Callable[[BulkMarkProgress], None] | None,
        *,
        changes: dict[str, SeenChange] | None = None,
    ) -> int | None:
        selected = self._selection(author, targets)
        if selected is None:
            return None
        read_locked = LockedPostCache().read
        changed = 0
        _report(progress, len(selected), 0, changed)
        if not selected:
            return 0
        with self._index.write_batch() as batch:
            for completed, item in enumerate(selected, 1):
                change = self._mark_selected(
                    item,
                    transition,
                    read_locked,
                    batch,
                    new_selection=changes is not None,
                )
                if change is not None:
                    changed += 1
                    if changes is not None:
                        changes[item.post_id] = change
                _report(progress, len(selected), completed, changed)
        return changed

    def _selection(
        self, author: str, targets: _MarkTargets
    ) -> list[_SelectedPost] | None:
        with self._index.connect() as connection:
            if not has_author(connection, author):
                return None
            query = _selection_query(author, targets)
            return [
                _SelectedPost(author, post_id, cast('str', folder))
                for post_id, folder in connection.execute(query)
            ]

    def _mark_selected(
        self,
        selected: _SelectedPost,
        transition: Callable[[PostSource], PostMarks],
        read_locked: _ReadLocked,
        batch: IndexWriteBatch,
        *,
        new_selection: bool,
    ) -> SeenChange | None:
        root = self._root.resolve()
        source = _saved_source(
            root, selected.author, selected.post_id, selected.folder, read_locked
        )
        if source is None or source.post.overview.access is PostAccess.locked:
            return None
        marks = transition(source)
        # Other authors can write to SQLite while we read the next saved post.
        with batch.transaction() as transaction:
            saved = self._persist(
                source,
                marks,
                read_locked,
                new_selection=new_selection,
                transaction=transaction,
            )
        if marks.seen_at == source.marks.seen_at:
            return None
        return SeenChange(source.marks.seen_at, marks.seen_at, saved.seen_revision)

    def _source(
        self, author: str, post_id: str, *, missing_body_conflict: bool = True
    ) -> PostSource | None:
        with self._index.connect() as connection:
            indexed = read_post_location(connection, author, post_id)
            root = self._root.resolve()
        if indexed is None:
            return None
        if indexed.folder is None:
            if missing_body_conflict:
                message = 'The post has no saved body for viewing marks'
                raise LibraryMarkConflictError(message)
            return None
        source = _saved_source(root, author, post_id, indexed.folder)
        if (
            source is None
            and missing_body_conflict
            and post_id in read_locked_posts(root, author)
        ):
            message = 'The locked post has no saved body for viewing marks'
            raise LibraryMarkConflictError(message)
        return source

    def _persist(
        self,
        source: PostSource,
        marks: PostMarks,
        read_locked: _ReadLocked = read_locked_posts,
        *,
        new_selection: bool = False,
        transaction: Connection | None = None,
    ) -> PostSource:
        folder = source.post.folder
        metadata = source.post.overview.post
        if folder is None:
            message = 'The post has no saved folder'
            raise LibraryMarkConflictError(message)
        if marks != source.marks:
            root = self._root.resolve()
            path = root / folder / VIEWER_RECORD_FILENAME
            check_containment(root, path)
            snapshot = ViewerSnapshot(source.marks, source.seen_revision)
            data = encode_viewer_record(
                metadata.author,
                metadata.id,
                marks,
                seen_revision=snapshot.revision_for(marks),
            )
            write_atomically(path, data)
            if new_selection:
                self._history.discard(metadata.author)

        def read_source() -> PostSource:
            refreshed = _saved_source(
                self._root.resolve(), metadata.author, metadata.id, folder, read_locked
            )
            if refreshed is None:
                message = 'The saved post disappeared while updating marks'
                raise _MissingMarkSourceError(message)
            return refreshed

        return self._index.update_marks(read_source, transaction=transaction)

    def _result(self, author: str, source: PostSource) -> PostMarkResult:
        with self._index.connect() as connection:
            summary = read_author(connection, author)
        if summary is None:
            message = 'The author disappeared while updating marks'
            raise _MissingMarkSourceError(message)
        detail = LibraryPostDetails(source.post, source.marks, source.cover_path)
        return PostMarkResult(summarize_post(detail), summary)


def _selection_query(author: str, targets: _MarkTargets) -> Select[str, str | None]:
    query = (
        posts_query(author, targets.filters)
        .with_only_columns(
            IndexPost.post_id, IndexPost.folder, maintain_column_froms=True
        )
        .where(
            IndexPost.access == PostAccess.open.value,
            IndexPost.folder.is_not(None),
        )
    )
    if targets.post_ids is None:
        return query
    # Bind the IDs once so the query orders the whole selection, even on large lists.
    ids = func.json_each(json.dumps(tuple(targets.post_ids))).table_valued('value')
    return query.where(IndexPost.post_id.in_(select(ids.c.value)))


def _saved_source(
    root: Path,
    author: str,
    post_id: str,
    folder: str,
    read_locked: _ReadLocked = read_locked_posts,
) -> PostSource | None:
    locked = read_locked(root, author).get(post_id)
    source = read_post_source(root, folder, locked_post=locked)
    if source is None:
        return None
    metadata = source.post.overview.post
    if metadata.author != author or metadata.id != post_id:
        message = 'The saved folder belongs to another post'
        raise InvalidPostRecordError(message)
    return source


def _seen(
    source: PostSource, *, seen: bool, now: datetime, preserve_updated: bool = False
) -> PostMarks:
    entries = (
        source.post.record.media.values() if source.post.record is not None else ()
    )
    return mark_seen(
        source.marks,
        seen=seen,
        now=now,
        latest_added_at=latest_media_added_at(entries),
        preserve_updated=preserve_updated,
    )


def _media_item(source: PostSource, media_id: str) -> LibraryMediaItem:
    if source.post.record is None or source.post.folder is None:
        message = 'The saved media disappeared while updating its position'
        raise _MissingMarkSourceError(message)
    entry = source.post.record.media.get(media_id)
    if entry is None:
        message = 'The saved media disappeared while updating its position'
        raise _MissingMarkSourceError(message)
    post = source.post.overview.post
    return LibraryMediaItem(
        post.id,
        post.created_at,
        source.post.folder,
        media_id,
        entry,
        source.marks.positions.get(media_id),
        _playback_thumbnail(source.post.folder, entry),
    )


def _playback_thumbnail(folder: str, entry: MediaEntry) -> str | None:
    if (
        entry.kind in {MediaKind.boosty_video, MediaKind.external_video}
        and entry.preview_path is not None
    ):
        return (PurePosixPath(folder) / entry.preview_path).as_posix()
    return None


def _report(
    callback: Callable[[BulkMarkProgress], None] | None,
    total: int,
    completed: int,
    changed: int,
) -> None:
    if callback is not None:
        callback(BulkMarkProgress(total, completed, changed))
