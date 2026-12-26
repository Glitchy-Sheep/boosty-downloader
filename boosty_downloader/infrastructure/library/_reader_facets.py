"""Indexed filter counts from a single snapshot, independent of the number of tags."""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from sqlalchemy import func, literal, select

from boosty_downloader.domain.library import (
    FilterFacets,
    KindCounts,
    LibraryContentKind,
    PostAccess,
    StatusCounts,
    TagCount,
)
from boosty_downloader.infrastructure.library._index_models import (
    IndexPost,
    IndexPostTag,
)
from boosty_downloader.infrastructure.library._reader_media import (
    is_media_unseen,
    media_query,
    read_media_counts,
)
from boosty_downloader.infrastructure.library._reader_predicates import (
    count_if,
    has_kind,
    is_incomplete,
    is_unseen,
)
from boosty_downloader.infrastructure.library._reader_queries import posts_query

if TYPE_CHECKING:
    from sqlalchemy import Connection
    from sqlalchemy.sql.selectable import CTE

    from boosty_downloader.domain.library import PostFilters
    from boosty_downloader.domain.library_media import MediaFilters, MediaSelection
    from boosty_downloader.infrastructure.library._reader_media import MediaQuery
    from boosty_downloader.infrastructure.library._reader_queries import PostQuery


def read_post_facets(
    connection: Connection, author: str, filters: PostFilters
) -> FilterFacets:
    """Keep the text search and the two other groups for each set of counts."""
    kinds = posts_query(author, replace(filters, kind=None)).order_by(None)
    without_status = replace(
        filters,
        unseen_only=False,
        favorites_only=False,
        locked_only=False,
        incomplete_only=False,
    )
    statuses = posts_query(author, without_status).order_by(None)
    tags, total = _tag_counts(
        connection, author, posts_query(author, replace(filters, tag=None))
    )
    return FilterFacets(
        _post_kind_counts(connection, kinds),
        _post_status_counts(connection, statuses),
        tags,
        total,
    )


def _post_kind_counts(connection: Connection, query: PostQuery) -> KindCounts:
    counts = query.with_only_columns(
        func.count(),
        count_if(has_kind(LibraryContentKind.image)),
        count_if(has_kind(LibraryContentKind.video)),
        count_if(has_kind(LibraryContentKind.audio)),
        count_if(has_kind(LibraryContentKind.file)),
        maintain_column_froms=True,
    )
    total, images, videos, audio, files = connection.execute(counts).one()
    return KindCounts(all=total, images=images, videos=videos, audio=audio, files=files)


def _post_status_counts(connection: Connection, query: PostQuery) -> StatusCounts:
    counts = query.with_only_columns(
        func.count(),
        count_if(is_unseen()),
        count_if(IndexPost.favorite.is_(True)),
        count_if(IndexPost.access == PostAccess.locked.value),
        count_if(is_incomplete()),
        maintain_column_froms=True,
    )
    total, unseen, fav, locked, incomplete = connection.execute(counts).one()
    return StatusCounts(total, unseen, fav, locked, incomplete)


def read_media_facets(
    connection: Connection, author: str, view: MediaSelection, filters: MediaFilters
) -> FilterFacets:
    """Count individual downloaded pieces, including retained media."""
    counts = read_media_counts(connection, author, filters)
    query = media_query(
        author, view, replace(filters, unseen_only=False, favorites_only=False)
    ).order_by(None)
    statuses = query.with_only_columns(
        func.count(),
        count_if(is_media_unseen()),
        count_if(IndexPost.favorite.is_(True)),
        maintain_column_froms=True,
    )
    total, unseen, fav = connection.execute(statuses).one()
    tags, total_tags = _tag_counts(
        connection, author, media_query(author, view, replace(filters, tag=None))
    )
    return FilterFacets(
        KindCounts.for_media(counts), StatusCounts(total, unseen, fav), tags, total_tags
    )


def _matches_per_post(query: PostQuery | MediaQuery) -> CTE:
    # Each matching post contributes one or its number of matching downloads.
    return (
        query.order_by(None)
        .with_only_columns(
            IndexPost.id,
            func.count().label('amount'),
            maintain_column_froms=True,
        )
        .group_by(IndexPost.id)
        .cte()
    )


def _tag_counts(
    connection: Connection, author: str, query: PostQuery | MediaQuery
) -> tuple[list[TagCount], int]:
    matches = _matches_per_post(query)
    amount = func.coalesce(func.sum(matches.c.amount), 0)
    tags = (
        select(IndexPostTag.tag, amount)
        .join(IndexPost, IndexPost.id == IndexPostTag.post_row_id)
        .outerjoin(matches, matches.c.id == IndexPost.id)
        .where(IndexPost.author == author, IndexPostTag.tag != '')
        .group_by(IndexPostTag.tag)
    )
    # Sum without the tag join so untagged and multi-tag posts count once.
    counts = tags.union_all(select(literal(None), amount)).order_by(
        IndexPostTag.tag.asc().nulls_first()
    )
    rows = connection.execute(counts)
    _, total = next(rows)
    return [TagCount(tag, count) for tag, count in rows], total
