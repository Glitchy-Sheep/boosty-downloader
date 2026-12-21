"""Independent writers must agree on canonical access, viewing marks and counts."""

from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeoutError
from contextlib import contextmanager
from datetime import timedelta
from multiprocessing import get_context
from threading import Event
from typing import TYPE_CHECKING
from unittest.mock import Mock

import pytest
from sqlalchemy import select
from support.viewer_read_library import (
    AUDIO_ID,
    NOW,
    OLD_ID,
    POST_ID,
    TEXT_ID,
    ReadLibrary,
    make_library,
    make_record,
    save_record,
)

from boosty_downloader.domain.library import PostAccess, PostFilters
from boosty_downloader.domain.library_errors import (
    LibraryMarkConflictError,
    LibraryWriteError,
)
from boosty_downloader.domain.library_media import MediaIdentity
from boosty_downloader.domain.stored_post import LockedPost
from boosty_downloader.infrastructure.library import _reader_mutations
from boosty_downloader.infrastructure.library._index_models import IndexMedia
from boosty_downloader.infrastructure.library.index import LibraryIndex
from boosty_downloader.infrastructure.library.indexed_post_store import (
    IndexedJsonPostStore,
)
from boosty_downloader.infrastructure.library.library_lock import (
    LibraryLockError,
    content_writer,
)
from boosty_downloader.infrastructure.library.reader import JsonLibraryReader

if TYPE_CHECKING:
    from collections.abc import Callable, Generator
    from pathlib import Path

    from boosty_downloader.domain.library_mutations import BulkMarkProgress


@pytest.fixture
def library(tmp_path: Path) -> ReadLibrary:
    return make_library(tmp_path / 'library')


@pytest.fixture
def writer(library: ReadLibrary) -> IndexedJsonPostStore:
    store = IndexedJsonPostStore(
        library.root, index=LibraryIndex(library.root), warn=pytest.fail
    )
    store.prepare()
    return store


@contextmanager
def _pause_before_commit(
    monkeypatch: pytest.MonkeyPatch, operation: str, save: Callable[[], object]
) -> Generator[None]:
    original = getattr(LibraryIndex, operation)
    ready = Event()
    resume = Event()

    def pause(index: LibraryIndex, *args: object, **kwargs: object) -> object:
        ready.set()
        assert resume.wait(timeout=10)
        return original(index, *args, **kwargs)

    monkeypatch.setattr(LibraryIndex, operation, pause)
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(save)
        try:
            assert ready.wait(timeout=10)
            yield
        finally:
            resume.set()
            future.result(timeout=10)


def test_late_mark_commit_preserves_newer_access_and_counts(
    library: ReadLibrary, writer: IndexedJsonPostStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    reader = library.reader
    with _pause_before_commit(
        monkeypatch,
        'update_marks',
        lambda: reader.set_favorite('writer', POST_ID, favorite=False),
    ):
        writer.save_locked_post(
            LockedPost(library.record.post, NOW + timedelta(days=1))
        )

    for current in (reader, JsonLibraryReader(library.root)):
        if current is not reader:
            assert current.prepare().posts_updated == 0
        detail = current.post('writer', POST_ID)
        assert detail is not None
        assert detail.content.overview.access is PostAccess.locked
        rows = current.list_posts('writer', PostFilters(locked_only=True)).rows
        assert POST_ID in {row.overview.post.id for row in rows}
        author = current.author('writer')
        assert author is not None
        assert author.counts.locked == 2
        assert author.counts.unseen == 1


@pytest.mark.parametrize('operation', ['upsert_post', 'update_access'])
def test_late_download_commit_preserves_newer_position(
    library: ReadLibrary,
    writer: IndexedJsonPostStore,
    monkeypatch: pytest.MonkeyPatch,
    operation: str,
) -> None:
    def download() -> None:
        with writer.write_session():
            if operation == 'upsert_post':
                writer.save_post(library.folder, library.record)
            else:
                writer.save_locked_post(
                    LockedPost(library.record.post, NOW + timedelta(days=1))
                )

    with _pause_before_commit(monkeypatch, operation, download):
        library.reader.set_position('writer', MediaIdentity(POST_ID, AUDIO_ID), 61, 90)
    marks = library.reader.get_marks('writer', POST_ID)
    assert marks is not None
    assert marks.positions[AUDIO_ID].seconds == 61
    with LibraryIndex(library.root).connect() as connection:
        assert (
            connection.scalar(
                select(IndexMedia.playback_position).where(
                    IndexMedia.media_id == AUDIO_ID
                )
            )
            == 61
        )
    assert library.reader.prepare().posts_updated == 0


def _change_favorite(root: Path, index_path: Path) -> bool:
    reader = JsonLibraryReader(root, index_path=index_path)
    return reader.set_favorite('writer', POST_ID, favorite=False) is not None


@pytest.mark.parametrize('separate_process', [False, True])
def test_separate_readers_preserve_independent_mark_changes(
    library: ReadLibrary, monkeypatch: pytest.MonkeyPatch, *, separate_process: bool
) -> None:
    index_path = library.root / 'cache' / 'index.db'
    other = JsonLibraryReader(library.root, index_path=index_path)
    other.prepare()
    original = _reader_mutations.write_atomically
    entered = Event()
    release = Event()

    def save(path: Path, data: bytes) -> None:
        if not entered.is_set():
            entered.set()
            assert release.wait(timeout=10)
        original(path, data)

    monkeypatch.setattr(_reader_mutations, 'write_atomically', save)
    peer = (
        ProcessPoolExecutor(max_workers=1, mp_context=get_context('spawn'))
        if separate_process
        else ThreadPoolExecutor(max_workers=1)
    )
    with peer, ThreadPoolExecutor(max_workers=1) as pool:
        assert peer.submit(_try_writing, library.root).result(timeout=15)
        reader = JsonLibraryReader(library.root, clock=lambda: NOW)
        first = pool.submit(reader.set_seen, 'writer', POST_ID, seen=True)
        assert entered.wait(timeout=10)
        second = peer.submit(_change_favorite, library.root, index_path)
        try:
            with pytest.raises(FutureTimeoutError):
                second.result(timeout=0.25)
        finally:
            release.set()
        assert first.result(timeout=10)
        assert second.result(timeout=10)
    marks = library.reader.get_marks('writer', POST_ID)
    assert marks is not None
    assert marks.seen_at == NOW
    assert not marks.favorite


def test_repurposed_cache_stops_before_publishing_another_mark(
    library: ReadLibrary, tmp_path: Path
) -> None:
    index_path = LibraryIndex(library.root).path
    other = make_library(tmp_path / 'other')
    peer = JsonLibraryReader(other.root, index_path=index_path)
    completed: list[int] = []
    saved: dict[Path, bytes] = {}

    def on_progress(progress: BulkMarkProgress) -> None:
        completed.append(progress.completed)
        if progress.completed == 1:
            saved.update({p: p.read_bytes() for p in library.root.rglob('viewer.json')})
            assert peer.prepare().rebuilt

    with pytest.raises(LibraryWriteError):
        library.reader.set_seen_many(
            'writer', PostFilters(), seen=True, progress=on_progress
        )
    assert completed == [0, 1]
    assert saved == {p: p.read_bytes() for p in library.root.rglob('viewer.json')}
    assert peer.prepare().posts_updated == 0


@pytest.mark.parametrize('during_read', [False, True])
def test_other_author_can_change_marks_during_selection(
    library: ReadLibrary, monkeypatch: pytest.MonkeyPatch, *, during_read: bool
) -> None:
    other = make_record('eeeeeeee-other', 'Another post')
    other.post.author = 'empty'
    save_record(library.root, library.store, other)
    library.reader.prepare()

    done = False

    def write_other() -> None:
        nonlocal done
        future = pool.submit(
            library.reader.set_favorite, 'empty', other.post.id, favorite=True
        )
        result = future.result(timeout=5)
        assert result is not None
        assert result.post.favorite
        done = True

    original = _reader_mutations.read_post_source

    def read(root: Path, folder: str, *, locked_post: LockedPost | None) -> object:
        if during_read and not done and folder.startswith('writer/'):
            write_other()
        return original(root, folder, locked_post=locked_post)

    def on_progress(progress: BulkMarkProgress) -> None:
        if not during_read and progress.completed == 1:
            write_other()

    monkeypatch.setattr(_reader_mutations, 'read_post_source', read)
    with ThreadPoolExecutor(max_workers=1) as pool:
        library.reader.set_seen_many(
            'writer', PostFilters(), seen=True, progress=on_progress
        )
    assert done


def test_undo_keeps_a_newer_seen_edit_from_another_reader(library: ReadLibrary) -> None:
    other = JsonLibraryReader(library.root, clock=lambda: NOW)
    selection = library.reader.set_seen_selection(
        'writer', frozenset({OLD_ID}), seen=False
    )
    assert selection is not None
    assert selection.undo
    other.set_seen('writer', OLD_ID, seen=True)
    other.set_seen('writer', OLD_ID, seen=False)
    assert library.reader.undo_seen_selection('writer', selection.undo) == 0
    marks = other.get_marks('writer', OLD_ID)
    assert marks is not None
    assert marks.seen_at is None


def test_undo_allows_another_reader_to_change_other_fields(
    library: ReadLibrary,
) -> None:
    other = JsonLibraryReader(library.root)
    selection = library.reader.set_seen_selection(
        'writer', frozenset({POST_ID}), seen=True
    )
    assert selection is not None
    assert selection.undo
    other.set_favorite('writer', POST_ID, favorite=False)
    other.set_position('writer', MediaIdentity(POST_ID, AUDIO_ID), 51, 90)
    assert library.reader.undo_seen_selection('writer', selection.undo) == 1
    marks = other.get_marks('writer', POST_ID)
    assert marks is not None
    assert not marks.favorite
    assert marks.positions[AUDIO_ID].seconds == 51


def test_missing_root_cannot_grant_a_content_lock(tmp_path: Path) -> None:
    with pytest.raises(LibraryLockError), content_writer(tmp_path / 'not-created'):
        pytest.fail('A writer was allowed to proceed without a lock')


def test_missing_author_cannot_start_a_mark_write(
    library: ReadLibrary, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        _reader_mutations.JsonMarkMutations,
        'set_favorite',
        Mock(side_effect=AssertionError('Missing author was not locked')),
    )
    assert library.reader.set_favorite('future', POST_ID, favorite=False) is None


def _try_writing(root: Path) -> bool:
    try:
        with content_writer(root):
            return True
    except LibraryLockError:
        return False


def test_content_writer_exclusion_across_processes(library: ReadLibrary) -> None:
    with ProcessPoolExecutor(max_workers=1, mp_context=get_context('spawn')) as process:
        with content_writer(library.root):
            assert not process.submit(_try_writing, library.root).result(timeout=15)
            assert library.reader.set_favorite('writer', POST_ID, favorite=False)
        assert process.submit(_try_writing, library.root).result(timeout=15)


@pytest.mark.parametrize('published', [True, False])
def test_new_selection_supersedes_undo_only_after_first_canonical_change(
    library: ReadLibrary, monkeypatch: pytest.MonkeyPatch, *, published: bool
) -> None:
    reader = library.reader
    first = reader.set_seen_selection('writer', frozenset({POST_ID}), seen=True)
    assert first is not None
    assert first.undo
    with monkeypatch.context() as patch:
        failure = Mock(side_effect=OSError)
        if published:
            patch.setattr(LibraryIndex, 'update_marks', failure)
        else:
            patch.setattr(_reader_mutations, 'write_atomically', failure)
        with pytest.raises(LibraryWriteError):
            reader.set_seen_selection('writer', frozenset({TEXT_ID}), seen=True)
    if published:
        retry = reader.set_seen_selection('writer', frozenset({TEXT_ID}), seen=True)
        assert retry is not None
        assert retry.count == 0
        assert retry.undo is None
        with pytest.raises(LibraryMarkConflictError):
            reader.undo_seen_selection('writer', first.undo)
    else:
        assert reader.undo_seen_selection('writer', first.undo) == 1
