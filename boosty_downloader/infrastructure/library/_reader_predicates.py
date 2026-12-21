"""Shared indexed predicates for post selections and author viewing counts."""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

from sqlalchemy import and_, case, false, func, or_, select

from boosty_downloader.domain.content_counters import RemoteCounter
from boosty_downloader.domain.library import LibraryContentKind, PostAccess
from boosty_downloader.domain.stored_post import MediaKind
from boosty_downloader.infrastructure.library._index_models import (
    IndexPost,
    IndexPostTag,
)

if TYPE_CHECKING:
    from sqlalchemy import ColumnElement

    from boosty_downloader.domain.library import PostFilters


_SAVED_KINDS: Final = {
    LibraryContentKind.video: (MediaKind.boosty_video, MediaKind.external_video),
    LibraryContentKind.image: (MediaKind.image,),
    LibraryContentKind.file: (MediaKind.file,),
    LibraryContentKind.audio: (MediaKind.audio,),
}
_REMOTE_KINDS: Final = {
    LibraryContentKind.video: (
        RemoteCounter.platform_video,
        RemoteCounter.external_video,
    ),
    LibraryContentKind.image: (RemoteCounter.image,),
    LibraryContentKind.file: (RemoteCounter.file,),
    LibraryContentKind.audio: (RemoteCounter.audio,),
}


def post_predicates(author: str, filters: PostFilters) -> list[ColumnElement[bool]]:
    """Build metadata and media predicates shared by indexed post selections."""
    predicates: list[ColumnElement[bool]] = [IndexPost.author == author]
    if filters.tag is not None:
        predicates.append(has_tag(filters.tag))
    if filters.kind is not None:
        kinds = filters.kind if isinstance(filters.kind, tuple) else (filters.kind,)
        predicates.append(or_(false(), *(has_kind(kind) for kind in kinds)))
    if filters.unseen_only:
        predicates.append(is_unseen())
    if filters.favorites_only:
        predicates.append(IndexPost.favorite.is_(True))
    if filters.locked_only:
        predicates.append(IndexPost.access == PostAccess.locked.value)
    if filters.incomplete_only:
        predicates.append(is_incomplete())
    return predicates


def count_if(predicate: ColumnElement[bool]) -> ColumnElement[int]:
    """Count matches, including zero for an empty selection."""
    return func.count(case((predicate, 1)))


def is_unseen() -> ColumnElement[bool]:
    """Select open posts never seen or with pieces added after their last view."""
    return and_(
        IndexPost.access == PostAccess.open.value,
        or_(IndexPost.seen_at.is_(None), IndexPost.pieces_added_at > IndexPost.seen_at),
    )


def has_tag(tag: str | tuple[str, ...]) -> ColumnElement[bool]:
    """Match any exact tag without duplicating a post with several matches."""
    tags = (tag,) if isinstance(tag, str) else tag
    return (
        select(IndexPostTag.post_row_id)
        .where(IndexPostTag.post_row_id == IndexPost.id, IndexPostTag.tag.in_(tags))
        .exists()
    )


def has_kind(kind: LibraryContentKind) -> ColumnElement[bool]:
    """Use current saved counts or the author's counters for locked previews."""
    saved = or_(
        *(
            func.coalesce(IndexPost.current_counts[item.value].as_integer(), 0) > 0
            for item in _SAVED_KINDS[kind]
        )
    )
    remote = or_(
        *(
            func.coalesce(IndexPost.content_counters[item.value].as_integer(), 0) > 0
            for item in _REMOTE_KINDS[kind]
        )
    )
    return or_(
        and_(IndexPost.folder.is_not(None), saved),
        and_(
            IndexPost.folder.is_(None),
            IndexPost.access == PostAccess.locked.value,
            remote,
        ),
    )


def is_incomplete() -> ColumnElement[bool]:
    """Match saved posts with at least one current download outstanding."""
    return and_(
        IndexPost.folder.is_not(None),
        or_(
            *(
                func.coalesce(IndexPost.current_counts[kind.value].as_integer(), 0)
                > func.coalesce(IndexPost.downloaded_counts[kind.value].as_integer(), 0)
                for kind in MediaKind
            )
        ),
    )
