"""Existing files require positive identification before any index maintenance."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from typing import TYPE_CHECKING
from unittest.mock import Mock

import pytest
from sqlalchemy import text
from support.index_files import foreign_database
from support.viewer_read_library import POST_ID, make_library

from boosty_downloader.infrastructure.library import index as index_module
from boosty_downloader.infrastructure.library._index_engine import UnsafeIndexPathError
from boosty_downloader.infrastructure.library.index import IndexStatus, LibraryIndex
from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2

if TYPE_CHECKING:
    from os import stat_result


@pytest.mark.parametrize('operation', ['ensure', 'rebuild', 'synchronize', 'write'])
@pytest.mark.parametrize('kind', ['foreign', 'empty', 'unknown', 'damaged'])
def test_unrecognized_file_stays_untouched(
    tmp_path: Path, operation: str, kind: str
) -> None:
    library = make_library(tmp_path / 'library')
    path = tmp_path / 'cache' / 'index.db'
    path.parent.mkdir()
    if kind == 'foreign':
        foreign_database(path)
    elif kind == 'damaged':
        path.write_bytes(b'SQLite format 3\x00' + bytes(170))
    else:
        path.write_bytes(b'' if kind == 'empty' else b'keep these bytes')
    before = path.read_bytes(), path.stat().st_mtime_ns
    index = LibraryIndex(library.root, index_path=path)

    def change_index() -> None:
        if operation == 'write':
            index.remove_post('writer', 'unknown')
        else:
            getattr(index, operation)()

    with pytest.raises(UnsafeIndexPathError, match='--cache-dir'):
        change_index()
    assert (path.read_bytes(), path.stat().st_mtime_ns) == before
    assert list(path.parent.iterdir()) == [path]


@pytest.mark.parametrize('operation', ['ensure', 'rebuild', 'synchronize', 'write'])
@pytest.mark.parametrize('journals', ['none', 'shared-memory', 'boosty-wal'])
def test_foreign_wal_database_and_its_sidecars_are_preserved(
    tmp_path: Path, operation: str, journals: str
) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root, index_path=tmp_path / 'cache' / 'index.db')
    path = index.path
    foreign_database(path)
    with closing(dbapi2.connect(path)) as db:
        db.execute('PRAGMA journal_mode=WAL')
    if journals == 'shared-memory':
        path.with_name('index.db-shm').write_bytes(b'unrelated data')
    elif journals == 'boosty-wal':
        source = LibraryIndex(library.root)
        with closing(dbapi2.connect(source.path)) as open_index:
            open_index.execute('SELECT * FROM meta').fetchall()
            source.rebuild()
            wal = source.path.with_name('index.db-wal')
            assert wal.stat().st_size > 0
            path.with_name('index.db-wal').write_bytes(wal.read_bytes())

    def snapshot() -> dict[str, bytes]:
        return {file.name: file.read_bytes() for file in path.parent.iterdir()}

    def change_index() -> None:
        if operation == 'write':
            index.remove_post('writer', 'unknown')
        else:
            getattr(index, operation)()

    before = snapshot()
    with pytest.raises(UnsafeIndexPathError):
        change_index()
    assert snapshot() == before


def test_concurrent_first_open_publishes_one_complete_index(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    library = make_library(tmp_path / 'library')
    path = tmp_path / 'cache' / 'index.db'
    indexes = [LibraryIndex(library.root, index_path=path) for _ in range(2)]
    ready = Barrier(2, timeout=10)
    create = index_module.create_empty_index

    def publish(path: Path) -> None:
        ready.wait()
        create(path)

    monkeypatch.setattr(index_module, 'create_empty_index', publish)
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = [pool.submit(index.synchronize) for index in indexes]
        assert all(task.result(timeout=15).rebuilt for task in tasks)
    assert indexes[0].status() is IndexStatus.current
    assert not indexes[1].synchronize().posts_updated


def test_replacement_after_preparation_is_rejected(tmp_path: Path) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root)
    replacement = tmp_path / 'different.db'
    before = foreign_database(replacement)
    replacement.replace(index.path)
    with pytest.raises(UnsafeIndexPathError, match='--cache-dir'):
        index.remove_post('writer', 'unknown')
    assert index.path.read_bytes() == before


def test_unknown_file_is_rejected_before_opening_for_write(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    library = make_library(tmp_path / 'library')
    path = tmp_path / 'cache' / 'index.db'
    foreign_database(path)
    record = Mock(wraps=dbapi2.connect)
    monkeypatch.setattr(dbapi2, 'connect', record)
    with pytest.raises(UnsafeIndexPathError):
        LibraryIndex(library.root, index_path=path).remove_post('writer', POST_ID)
    modes = [str(call.args[0]) for call in record.call_args_list]
    assert modes
    assert all('mode=ro' in uri for uri in modes)


@pytest.mark.parametrize(
    'ddl',
    [
        'CREATE TABLE personal_notes (message TEXT)',
        'CREATE TABLE sqliteNotes (message TEXT)',
        'CREATE VIEW notes AS SELECT title FROM posts',
        'DROP TABLE posts_fts',
    ],
)
def test_unmarked_mixed_use_database_cannot_be_reset(tmp_path: Path, ddl: str) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root)
    with closing(dbapi2.connect(index.path)) as db, db:
        db.execute('PRAGMA application_id=0')
        db.execute('UPDATE meta SET schema_version=5')
        db.execute(ddl)
        if ddl == 'DROP TABLE posts_fts':
            db.execute('CREATE TABLE posts_fts(title TEXT)')
    before = index.path.read_bytes()
    with pytest.raises(UnsafeIndexPathError):
        index.rebuild()
    assert index.path.read_bytes() == before


def test_unmarked_legacy_index_is_recognized_by_its_schema(tmp_path: Path) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root)
    with closing(dbapi2.connect(index.path)) as db, db:
        db.execute('PRAGMA application_id=0')
        db.execute('UPDATE meta SET schema_version=1')
    assert index.ensure() is IndexStatus.incompatible
    with index.connect() as connection:
        assert connection.scalar(text('PRAGMA application_id')) != 0
    assert index.status() is IndexStatus.current


@pytest.mark.parametrize('suffix', ['-wal', '-journal', '-shm'])
def test_missing_index_cannot_claim_unrelated_sidecars(
    tmp_path: Path, suffix: str
) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root, index_path=tmp_path / 'index.db')
    sidecar = tmp_path / f'index.db{suffix}'
    sidecar.write_bytes(b'unrelated file')
    with pytest.raises(UnsafeIndexPathError):
        index.ensure()
    assert sidecar.read_bytes() == b'unrelated file'
    assert not index.path.exists()


@pytest.mark.parametrize('suffix', ['-wal', '-journal', '-shm'])
def test_owned_index_cannot_claim_unrecognized_sidecar(
    tmp_path: Path, suffix: str
) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root)
    original = index.path.read_bytes()
    sidecar = index.path.with_name(f'index.db{suffix}')
    sidecar.write_bytes(b'unrelated file')
    with pytest.raises(UnsafeIndexPathError, match='--cache-dir'):
        index.rebuild()
    assert sidecar.read_bytes() == b'unrelated file'
    assert index.path.read_bytes() == original


def test_concurrent_reader_can_observe_partially_created_shared_memory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    library = make_library(tmp_path / 'library')
    index = LibraryIndex(library.root)
    sidecar = index.path.with_name('index.db-shm')
    sidecar.write_bytes(bytes(3))
    inspect = Path.lstat

    def observe(path: Path) -> stat_result:
        info = inspect(path)
        if path == sidecar and info.st_size == 3:
            path.unlink()
        return info

    monkeypatch.setattr(Path, 'lstat', observe)
    assert index.status() is IndexStatus.current
