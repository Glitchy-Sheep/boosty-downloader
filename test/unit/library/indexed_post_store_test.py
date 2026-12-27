"""Canonical saves remain durable when optional index updates cannot complete."""

from __future__ import annotations

import asyncio
import os
from contextlib import closing
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from typing import TYPE_CHECKING
from unittest.mock import Mock

import pytest
from sqlalchemy import event, select, text
from sqlalchemy.exc import OperationalError

from boosty_downloader.domain.library_marks import PlaybackPosition, PostMarks
from boosty_downloader.domain.stored_post import (
    AuthorInfo,
    LockedPost,
    MediaBlock,
    MediaEntry,
    MediaKind,
    MediaStatus,
    PostMetadata,
    PostSync,
    StoredPost,
)
from boosty_downloader.infrastructure.library import (
    _index_observations,
    author_records,
    index_sources,
)
from boosty_downloader.infrastructure.library import (
    index as index_module,
)
from boosty_downloader.infrastructure.library import (
    index_writer as writer_module,
)
from boosty_downloader.infrastructure.library._index_models import (
    IndexAuthor,
    IndexPost,
)
from boosty_downloader.infrastructure.library.errors import InvalidAuthorRecordError
from boosty_downloader.infrastructure.library.index import LibraryIndex
from boosty_downloader.infrastructure.library.index_sources import (
    read_author_source,
    read_locked_fingerprint,
    read_post_source,
)
from boosty_downloader.infrastructure.library.indexed_post_store import (
    IndexedJsonPostStore,
)
from boosty_downloader.infrastructure.library.library_format import initialize_library
from boosty_downloader.infrastructure.library.post_marks import JsonPostMarks
from boosty_downloader.infrastructure.library.post_store import JsonPostStore
from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2

if TYPE_CHECKING:
    from pathlib import Path

    from sqlalchemy import RowMapping

NOW = datetime(2026, 11, 9, 12, tzinfo=timezone.utc)
POST_ID = 'abcdefgh-first'
AUDIO_ID = 'audio:lesson'


@dataclass(frozen=True)
class LibraryFixture:
    root: Path
    raw: JsonPostStore
    store: IndexedJsonPostStore
    index: LibraryIndex
    folder: str
    record: StoredPost
    warnings: list[str]


@pytest.fixture
def library(tmp_path: Path) -> LibraryFixture:
    root = tmp_path / 'library'
    initialize_library(root)
    raw = JsonPostStore(root)
    record = StoredPost(
        post=PostMetadata(
            POST_ID,
            'writer',
            f'https://boosty.to/writer/posts/{POST_ID}',
            'Original post',
            NOW,
            NOW,
        ),
        sync=PostSync(NOW, NOW),
        blocks=[MediaBlock(AUDIO_ID)],
        media={AUDIO_ID: MediaEntry(MediaKind.audio, MediaStatus.pending, NOW, 0)},
    )
    folder = raw.choose_post_folder(record.post)
    raw.save_post(folder, record)
    raw.save_author(AuthorInfo('writer', NOW, title='Original blog'))
    JsonPostMarks(root).save_marks(
        'writer',
        POST_ID,
        PostMarks(favorite=True, positions={AUDIO_ID: PlaybackPosition(12.5)}),
    )
    warnings: list[str] = []
    index = LibraryIndex(root)
    store = IndexedJsonPostStore(root, index=index, warn=warnings.append)
    store.prepare()
    return LibraryFixture(root, raw, store, index, folder, record, warnings)


def _rows(index: LibraryIndex) -> list[RowMapping]:
    with index.connect() as connection:
        return list(
            connection.execute(select(IndexPost).order_by(IndexPost.post_id)).mappings()
        )


def _author(index: LibraryIndex) -> RowMapping:
    with index.connect() as connection:
        return (
            connection.execute(
                select(IndexAuthor).where(IndexAuthor.author == 'writer')
            )
            .mappings()
            .one()
        )


def _saved_record(library: LibraryFixture) -> StoredPost:
    located = library.raw.find_post('writer', POST_ID)
    assert located is not None
    assert located.record is not None
    return located.record


def _saved_author(library: LibraryFixture) -> AuthorInfo:
    author = library.raw.load_author('writer')
    assert author is not None
    return author


def _locked(
    record: StoredPost, *, post_id: str = POST_ID, title: str = 'Locked'
) -> LockedPost:
    return LockedPost(replace(record.post, id=post_id, title=title), NOW)


def test_unchanged_locked_file_is_decoded_once_per_run(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    locked = _locked(library.record, post_id='ijklmnop-other')
    library.raw.save_locked_post(locked)
    decode = Mock(wraps=author_records.decode_locked_posts)
    monkeypatch.setattr(author_records, 'decode_locked_posts', decode)
    monkeypatch.setattr(index_sources, 'decode_locked_posts', decode)

    library.store.save_author(_saved_author(library))
    for _ in range(3):
        assert library.store.load_locked_post('writer', locked.post.id) == locked
        library.store.clear_locked_post('writer', POST_ID)
        library.store.save_post(library.folder, library.record)

    assert library.warnings == []
    assert decode.call_count == 1
    assert _rows(library.index)[0]['access'] == 'open'


def test_locked_cache_uses_path_identity_when_descriptor_ctime_differs(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    library.raw.save_locked_post(_locked(library.record))
    cache = author_records.LockedPostCache()
    fstat = os.fstat

    def descriptor_stat(fd: int) -> os.stat_result:
        info = fstat(fd)
        return os.stat_result(
            info, {'st_ctime_ns': info.st_ctime_ns + 1, 'st_mtime_ns': info.st_mtime_ns}
        )

    with monkeypatch.context() as patch:
        patch.setattr(os, 'fstat', descriptor_stat)
        source = read_author_source(library.root, 'writer', cache=cache)

    assert cache.read(library.root, 'writer') is source.locked_posts


def test_cached_access_is_bound_to_the_exact_author(library: LibraryFixture) -> None:
    locked = _locked(library.record)
    library.raw.save_locked_post(locked)
    path = library.root / 'writer' / '.boosty-downloader' / 'locked.json'
    other = library.root / 'Writer' / '.boosty-downloader' / 'locked.json'
    if not other.exists():
        other.parent.mkdir(parents=True)
        other.hardlink_to(path)
    before = path.read_bytes()
    assert library.store.load_locked_post('writer', POST_ID) == locked
    with pytest.raises(InvalidAuthorRecordError):
        library.store.clear_locked_post('Writer', POST_ID)
    assert other.read_bytes() == path.read_bytes() == before


def test_replaced_access_file_is_seen_even_with_same_size_and_mtime(
    library: LibraryFixture,
) -> None:
    path = library.root / 'writer' / '.boosty-downloader' / 'locked.json'
    first = _locked(library.record, title='First')
    second = _locked(library.record, title='Other')
    library.store.save_locked_post(first)
    before = path.stat()
    assert library.store.load_locked_post('writer', POST_ID) == first

    library.raw.save_locked_post(second)
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert path.stat().st_size == before.st_size
    library.store.save_post(library.folder, library.record)
    assert _rows(library.index)[0]['title'] == 'Other'
    assert library.store.load_locked_post('writer', POST_ID) == second

    path.unlink()
    library.store.clear_locked_post('writer', POST_ID)
    assert library.store.load_locked_post('writer', POST_ID) is None
    assert _rows(library.index)[0]['access'] == 'open'
    assert library.warnings == []


def test_constructor_and_lookup_do_not_create_index(tmp_path: Path):
    root = tmp_path / 'absent'
    index = LibraryIndex(root)
    store = IndexedJsonPostStore(root, index=index, warn=Mock())
    assert store.find_post('writer', POST_ID) is None
    assert store.load_author('writer') is None
    assert store.load_locked_post('writer', POST_ID) is None
    assert not root.exists()


def test_prepare_and_post_saves_do_not_repeat_full_preparation(
    library: LibraryFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    ensure = Mock(wraps=library.index.ensure)
    monkeypatch.setattr(library.index, 'ensure', ensure)
    scan = Mock(side_effect=AssertionError('Unexpected whole-library scan'))
    monkeypatch.setattr(index_module, 'scan_authors', scan)
    library.store.prepare()
    library.store.save_post(library.folder, library.record)
    library.store.save_post(library.folder, library.record)
    ensure.assert_not_called()
    scan.assert_not_called()
    assert not library.warnings


def test_post_save_refreshes_complete_projection_and_preserves_marks(
    library: LibraryFixture,
):
    marks_file = library.root / library.folder / 'viewer.json'
    before = marks_file.read_bytes()
    library.record.media[AUDIO_ID].status = MediaStatus.downloaded
    library.record.media[AUDIO_ID].path = 'lesson.mp3'
    library.record.media[AUDIO_ID].size = 123
    library.record.post.title = 'Updated title'
    library.store.save_post(library.folder, library.record)
    row = _rows(library.index)[0]
    assert row['title'] == 'Updated title'
    assert row['downloaded_counts']['audio'] == 1
    assert sum(row['downloaded_counts'].values()) == 1
    assert row['favorite'] is True
    with library.index.connect() as connection:
        assert connection.scalar(text('SELECT playback_position FROM media')) == 12.5
        assert (
            connection.scalar(text('SELECT original_title FROM posts_fts'))
            == 'Updated title'
        )
    assert marks_file.read_bytes() == before
    assert not library.warnings


def test_download_reuses_one_connection_with_a_commit_after_each_save(
    library: LibraryFixture,
) -> None:
    engine = index_module._engine(library.index.path, writable=True)
    opened, committed, closed = Mock(), Mock(), Mock()
    event.listen(engine, 'connect', opened)
    event.listen(engine, 'commit', committed)
    event.listen(engine, 'close', closed)
    try:
        with library.store.write_session():
            library.store.save_author(AuthorInfo('writer', NOW, title='New blog'))
            assert _author(library.index)['title'] == 'New blog'
            for title in ('First', 'Second'):
                library.record.post.title = title
                library.store.save_post(library.folder, library.record)
                assert _rows(library.index)[0]['title'] == title
            library.store.save_locked_post(_locked(library.record))
            assert _rows(library.index)[0]['access'] == 'locked'
            opened.assert_called_once()
            closed.assert_not_called()
            assert committed.call_count == 4
        closed.assert_called_once()
    finally:
        event.remove(engine, 'connect', opened)
        event.remove(engine, 'commit', committed)
        event.remove(engine, 'close', closed)
    assert not library.warnings


def test_download_stops_indexing_if_another_library_takes_over_the_cache(
    library: LibraryFixture, tmp_path: Path
) -> None:
    other_root = tmp_path / 'other'
    initialize_library(other_root)
    other = LibraryIndex(other_root, index_path=library.index.path)
    with library.store.write_session():
        library.store.save_post(library.folder, library.record)
        other.ensure()
        for title in ('First', 'Second'):
            library.record.post.title = title
            library.store.save_post(library.folder, library.record)
    assert _rows(other) == []
    assert _saved_record(library).post.title == 'Second'
    assert len(library.warnings) == 1
    assert 'IndexNotPreparedError' in library.warnings[0]


def test_download_releases_the_connection_after_an_index_failure_and_cancellation(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine = index_module._engine(library.index.path, writable=True)
    closed = Mock()
    event.listen(engine, 'close', closed)
    monkeypatch.setattr(
        index_module, 'write_posts', Mock(side_effect=RuntimeError('unavailable'))
    )

    def cancel_after_save() -> None:
        with library.store.write_session():
            library.record.post.title = 'Available in JSON'
            library.store.save_post(library.folder, library.record)
            raise asyncio.CancelledError

    try:
        with pytest.raises(asyncio.CancelledError):
            cancel_after_save()
        closed.assert_called_once()
    finally:
        event.remove(engine, 'close', closed)
    assert _saved_record(library).post.title == 'Available in JSON'
    assert _rows(library.index)[0]['title'] == 'Original post'
    assert len(library.warnings) == 1


def test_failed_download_commit_releases_the_writer_before_the_run_ends(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine = index_module._engine(library.index.path, writable=True)
    with library.store.write_session():
        failure = dbapi2.OperationalError('database is locked')
        monkeypatch.setattr(engine.dialect, 'do_commit', Mock(side_effect=failure))
        library.store.save_author(AuthorInfo('writer', NOW, title='Saved'))
        assert len(library.warnings) == 1
        with closing(dbapi2.connect(library.index.path, timeout=0.1)) as peer:
            peer.execute('BEGIN IMMEDIATE').close()
            peer.rollback()
    assert _saved_author(library).title == 'Saved'
    assert _author(library.index)['title'] == 'Original blog'


def test_download_stops_if_the_open_index_changes_owner(
    library: LibraryFixture,
) -> None:
    with library.store.write_session():
        library.store.save_author(AuthorInfo('writer', NOW, title='First'))
        with closing(dbapi2.connect(library.index.path)) as peer:
            peer.execute('PRAGMA application_id=101').close()
            peer.commit()
        library.store.save_author(AuthorInfo('writer', NOW, title='Second'))
    assert len(library.warnings) == 1
    assert 'UnsafeIndexPathError' in library.warnings[0]
    assert _saved_author(library).title == 'Second'
    with closing(dbapi2.connect(library.index.path)) as peer:
        assert peer.execute('SELECT title FROM authors').fetchall() == [('First',)]


def test_download_rechecks_the_active_index_for_new_hard_links(
    library: LibraryFixture,
) -> None:
    alias = library.root / 'alias.db'
    with library.store.write_session():
        library.store.save_post(library.folder, library.record)
        alias.hardlink_to(library.index.path)
        try:
            library.record.post.title = 'Updated'
            library.store.save_post(library.folder, library.record)
        finally:
            alias.unlink()
    assert _saved_record(library).post.title == 'Updated'
    assert _rows(library.index)[0]['title'] == 'Original post'
    assert len(library.warnings) == 1
    assert 'UnsafeIndexPathError' in library.warnings[0]


def test_canonical_save_failure_is_not_an_index_warning(library: LibraryFixture):
    before = _rows(library.index)
    with pytest.raises(ValueError, match='Invalid folder'):
        library.store.save_post('elsewhere', library.record)
    assert _rows(library.index) == before
    assert not library.warnings


def test_failed_index_update_warns_once_and_stops_later_attempts(
    library: LibraryFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    update = Mock(side_effect=OperationalError('unused', {}, RuntimeError('locked')))
    monkeypatch.setattr(library.index, 'upsert_post', update)
    library.store.save_post(library.folder, library.record)
    library.record.post.title = 'Second successful canonical save'
    library.store.save_post(library.folder, library.record)
    library.store.save_author(AuthorInfo('writer', NOW, title='Later author'))
    library.store.save_locked_post(_locked(library.record))
    library.store.prepare()
    update.assert_called_once()
    assert _saved_record(library).post.title == library.record.post.title
    assert _saved_author(library).title == 'Later author'
    assert library.raw.load_locked_post('writer', POST_ID) is not None
    assert len(library.warnings) == 1
    assert library.warnings[0].startswith('Library index update failed')
    assert str(library.root / '.boosty-downloader' / 'index.db') in library.warnings[0]
    assert '\\\\?\\' not in library.warnings[0]
    assert '--cache-dir' in library.warnings[0]
    assert 'reindex' in library.warnings[0]
    assert 'unused' not in library.warnings[0]


def test_driver_failure_creating_index_keeps_post_saves_enabled(
    library: LibraryFixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / 'cache' / 'index.db'
    store = IndexedJsonPostStore(
        library.root,
        index=LibraryIndex(library.root, index_path=path),
        warn=library.warnings.append,
    )
    failure = dbapi2.OperationalError('database or disk is full')
    monkeypatch.setattr(dbapi2, 'connect', Mock(side_effect=failure))
    store.prepare()
    library.record.post.title = 'Saved with a full cache disk'
    store.save_post(library.folder, library.record)
    assert _saved_record(library).post.title == library.record.post.title
    assert len(library.warnings) == 1
    assert not list(path.parent.iterdir())


def test_failed_preparation_does_not_block_canonical_saves(
    library: LibraryFixture, tmp_path: Path
):
    path = tmp_path / 'unusable' / 'index.db'
    path.mkdir(parents=True)
    warnings: list[str] = []
    store = IndexedJsonPostStore(
        library.root,
        index=LibraryIndex(library.root, index_path=path),
        warn=warnings.append,
    )
    store.prepare()
    library.record.post.title = 'Saved without cache'
    store.save_post(library.folder, library.record)
    store.save_author(AuthorInfo('writer', NOW, title='Saved author'))
    assert _saved_record(library).post.title == 'Saved without cache'
    assert len(warnings) == 1
    assert path.is_dir()


def test_cancellation_propagates_after_the_canonical_save(
    library: LibraryFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(
        library.index, 'upsert_post', Mock(side_effect=asyncio.CancelledError)
    )
    library.record.post.title = 'Durable before cancellation'
    with pytest.raises(asyncio.CancelledError):
        library.store.save_post(library.folder, library.record)
    assert _saved_record(library).post.title == library.record.post.title
    assert not library.warnings


def test_corrupt_marks_disable_only_indexing(library: LibraryFixture):
    marks_file = library.root / library.folder / 'viewer.json'
    marks_file.write_bytes(b'broken viewing marks')
    library.record.post.title = 'Saved despite unreadable marks'
    library.store.save_post(library.folder, library.record)
    assert _saved_record(library).post.title == library.record.post.title
    assert marks_file.read_bytes() == b'broken viewing marks'
    assert len(library.warnings) == 1
    assert 'InvalidViewerRecordError' in library.warnings[0]


def test_confirming_open_access_skips_current_rows_but_repairs_stale_sources(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    write = Mock(wraps=_index_observations.write_posts)
    count = Mock(wraps=_index_observations.refresh_author_counts)
    monkeypatch.setattr(_index_observations, 'write_posts', write)
    monkeypatch.setattr(_index_observations, 'refresh_author_counts', count)

    library.store.clear_locked_post('writer', POST_ID)
    write.assert_not_called()
    count.assert_not_called()

    library.record.post.title = 'New title outside the index'
    library.raw.save_post(library.folder, library.record)
    library.store.clear_locked_post('writer', POST_ID)
    assert _rows(library.index)[0]['title'] == library.record.post.title

    JsonPostMarks(library.root).save_marks('writer', POST_ID, PostMarks())
    library.store.clear_locked_post('writer', POST_ID)
    assert _rows(library.index)[0]['favorite'] is False
    assert write.call_count == count.call_count == 2
    assert not library.warnings


def test_access_changes_keep_saved_body_and_marks(library: LibraryFixture):
    marks_file = library.root / library.folder / 'viewer.json'
    before = marks_file.read_bytes()
    library.store.save_locked_post(_locked(library.record))
    row = _rows(library.index)[0]
    assert row['access'] == 'locked'
    assert row['title'] == 'Locked'
    assert row['folder'] == library.folder
    assert row['favorite'] is True
    assert row['current_counts']['audio'] == 1
    assert sum(row['current_counts'].values()) == 1
    assert _author(library.index)['locked_post_count'] == 1
    assert _author(library.index)['locked_json_synced'] is True
    library.store.clear_locked_post('writer', POST_ID)
    row = _rows(library.index)[0]
    assert row['access'] == 'open'
    assert row['title'] == library.record.post.title
    assert row['favorite'] is True
    assert _author(library.index)['locked_post_count'] == 0
    assert marks_file.read_bytes() == before
    assert not library.warnings


def test_locked_only_post_gets_a_row_and_clearing_removes_it(library: LibraryFixture):
    post_id = 'ijklmnop-locked-only'
    before = set((library.root / 'writer').iterdir())
    library.store.save_locked_post(_locked(library.record, post_id=post_id))
    locked = next(row for row in _rows(library.index) if row['post_id'] == post_id)
    assert locked['folder'] is None
    assert locked['access'] == 'locked'
    assert set((library.root / 'writer').iterdir()) == before
    library.store.clear_locked_post('writer', post_id)
    assert [row['post_id'] for row in _rows(library.index)] == [POST_ID]
    assert _author(library.index)['post_count'] == 1


def test_recordless_folder_does_not_keep_cleared_locked_row(library: LibraryFixture):
    library.store.save_locked_post(_locked(library.record))
    (library.root / library.folder / 'post.json').unlink()
    marks_file = library.root / library.folder / 'viewer.json'
    before = marks_file.read_bytes()
    library.store.clear_locked_post('writer', POST_ID)
    assert _rows(library.index) == []
    assert marks_file.read_bytes() == before


def test_author_save_does_not_claim_unindexed_access_observations(
    library: LibraryFixture,
):
    before = _author(library.index)
    library.raw.save_locked_post(_locked(library.record))
    library.store.save_author(AuthorInfo('writer', NOW, title='New blog title'))
    after = _author(library.index)
    assert after['title'] == 'New blog title'
    assert after['locked_json_mtime_ns'] == before['locked_json_mtime_ns']
    assert after['locked_json_size'] == before['locked_json_size']
    assert _rows(library.index)[0]['access'] == 'open'
    assert read_locked_fingerprint(library.root, 'writer') is not None


def test_stale_access_snapshot_stays_dirty_across_later_updates(
    library: LibraryFixture,
):
    library.store.save_locked_post(_locked(library.record))
    library.raw.save_locked_post(
        _locked(library.record, title='Unindexed external change')
    )
    other = _locked(library.record, post_id='ijklmnop-other')
    library.store.save_locked_post(other)
    assert _author(library.index)['locked_json_synced'] is False
    first = next(row for row in _rows(library.index) if row['post_id'] == POST_ID)
    assert first['title'] == 'Locked'
    library.store.save_locked_post(
        replace(other, teaser_path='.boosty-downloader/teasers/new.jpg')
    )
    library.store.save_author(AuthorInfo('writer', NOW, title='Still dirty'))
    assert _author(library.index)['locked_json_synced'] is False


def test_dirty_access_state_is_not_confused_with_missing_file(library: LibraryFixture):
    library.store.save_locked_post(_locked(library.record))
    library.raw.save_locked_post(_locked(library.record, title='Unindexed change'))
    library.store.save_locked_post(_locked(library.record, post_id='ijklmnop-other'))
    assert _author(library.index)['locked_json_synced'] is False
    (library.root / 'writer' / '.boosty-downloader' / 'locked.json').unlink()
    library.store.clear_locked_post('writer', 'ijklmnop-other')
    author = _author(library.index)
    assert author['locked_json_mtime_ns'] is None
    assert author['locked_json_size'] is None
    assert author['locked_json_synced'] is False
    assert _rows(library.index)[0]['access'] == 'locked'
    library.index.rebuild()
    assert _author(library.index)['locked_json_synced'] is True
    assert _rows(library.index)[0]['access'] == 'open'


def test_access_transaction_rolls_back_metadata_and_post_on_failure(
    library: LibraryFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    before = _author(library.index)
    posts = _rows(library.index)
    monkeypatch.setattr(
        _index_observations,
        'write_posts',
        Mock(side_effect=OperationalError('statement', {}, RuntimeError('locked'))),
    )
    library.store.save_locked_post(_locked(library.record))
    assert _author(library.index) == before
    assert _rows(library.index) == posts
    assert library.raw.load_locked_post('writer', POST_ID) is not None
    assert len(library.warnings) == 1


def test_missing_index_rebuild_during_access_update_marks_complete(
    library: LibraryFixture,
):
    library.index.path.unlink()
    library.store.save_locked_post(_locked(library.record))
    assert _rows(library.index)[0]['access'] == 'locked'
    assert _author(library.index)['locked_json_synced'] is True
    assert not library.warnings


def test_direct_readers_return_known_sources_without_scans(library: LibraryFixture):
    author = read_author_source(library.root, 'writer')
    post = read_post_source(library.root, library.folder)
    assert author.info is not None
    assert author.info.title == 'Original blog'
    assert author.author_fingerprint is not None
    assert post is not None
    assert post.post.record == library.record
    assert post.marks.favorite is True
    assert read_author_source(library.root, 'unknown').info is None


@pytest.mark.parametrize(
    'folder',
    [
        '../elsewhere',
        '/absolute',
        'writer/post/extra',
        'writer//post',
        'writer/../post',
    ],
)
def test_direct_post_reader_rejects_invalid_relative_paths(
    library: LibraryFixture, folder: str
):
    with pytest.raises(
        ValueError, match=r'Invalid relative post folder|single portable directory'
    ):
        read_post_source(library.root, folder)


def test_direct_post_reader_rejects_another_posts_access(library: LibraryFixture):
    locked = _locked(library.record, post_id='ijklmnop-other')
    with pytest.raises(ValueError, match='another post'):
        read_post_source(library.root, library.folder, locked_post=locked)


def test_access_snapshot_failure_does_not_block_the_canonical_write(
    library: LibraryFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(
        writer_module,
        'read_locked_fingerprint',
        Mock(side_effect=OSError('unreadable snapshot')),
    )
    library.store.save_locked_post(_locked(library.record))
    assert library.raw.load_locked_post('writer', POST_ID) is not None
    assert len(library.warnings) == 1
    assert _rows(library.index)[0]['access'] == 'open'


def test_first_save_can_prepare_a_missing_index(
    library: LibraryFixture, tmp_path: Path
):
    root = tmp_path / 'new-library'
    initialize_library(root)
    index = LibraryIndex(root)
    warnings: list[str] = []
    store = IndexedJsonPostStore(root, index=index, warn=warnings.append)
    store.save_author(AuthorInfo('writer', NOW))
    store.save_locked_post(_locked(library.record))
    assert _author(index)['locked_json_synced'] is True
    assert _rows(index)[0]['access'] == 'locked'
    assert not warnings


def test_direct_post_reader_rejects_another_authors_access(library: LibraryFixture):
    locked = LockedPost(replace(library.record.post, author='other'), NOW)
    with pytest.raises(ValueError, match='another post'):
        read_post_source(library.root, library.folder, locked_post=locked)
