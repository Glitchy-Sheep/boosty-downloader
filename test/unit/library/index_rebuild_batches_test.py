"""Rebuild batches preserve post ownership across author and batch boundaries."""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from sqlalchemy import text
from unit.library import index_test
from unit.library.index_test import POST_ID

from boosty_downloader.infrastructure.library import index
from boosty_downloader.infrastructure.library.index import (
    IndexBuildCounts,
    LibraryIndex,
)

if TYPE_CHECKING:
    import pytest
    from unit.library.index_test import LibraryFixture

library = index_test.library


def test_rebuild_joins_search_media_and_tags_across_batches(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(index, '_POST_BATCH_SIZE', 2)
    identities = [
        ('writer', 'abcdefgh-other'),
        ('writer', 'ijklmnop'),
        ('guest', POST_ID),
    ]
    for author, post_id in identities:
        title = f'{author} {post_id}'
        post = replace(
            library.record.post, author=author, id=post_id, title=title, tags=[title]
        )
        library.store.save_post(
            library.store.choose_post_folder(post), replace(library.record, post=post)
        )
    db = LibraryIndex(library.root)
    for _ in range(2):
        assert db.rebuild() == IndexBuildCounts(authors=2, posts=4)
        _check_joins(db)


def _check_joins(db: LibraryIndex) -> None:
    with db.connect() as connection:
        matching = connection.scalar(
            text(
                'SELECT count(*) FROM posts AS p '
                'JOIN posts_fts AS f ON f.rowid=p.id AND f.original_title=p.title '
                'JOIN media AS m ON m.post_row_id=p.id '
                'AND m.author=p.author AND m.post_id=p.post_id '
                'JOIN post_tags AS t ON t.post_row_id=p.id AND t.tag=p.title'
            )
        )
        assert matching == 6
        assert connection.scalar(text('SELECT count(*) FROM posts_fts')) == 4
        assert connection.scalar(text('SELECT count(*) FROM media')) == 8
        assert connection.scalar(text('SELECT count(*) FROM post_tags')) == 5
