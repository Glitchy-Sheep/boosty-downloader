"""Scoped SQLite connections and filesystem safety for a disposable index."""

from __future__ import annotations

import os
from contextlib import ExitStack, closing
from functools import cache
from stat import S_ISDIR, S_ISREG
from time import monotonic, sleep
from typing import TYPE_CHECKING, Final

from sqlalchemy import create_engine, event, text
from sqlalchemy.pool import NullPool

from boosty_downloader.infrastructure.library._index_ownership import (
    UnsafeIndexPathError,
    check_physical_index,
    require_index_owner,
)
from boosty_downloader.infrastructure.library._media_paths import is_link
from boosty_downloader.infrastructure.library.sqlite_driver import database_uri, dbapi2

if TYPE_CHECKING:
    from collections.abc import Iterator
    from os import stat_result
    from pathlib import Path

    from sqlalchemy import Connection, Engine
    from sqlalchemy.pool import ConnectionPoolEntry

SQLITE_TIMEOUT_SECONDS: Final = 2.0
INDEX_SIDECAR_SUFFIXES: Final = ('-wal', '-shm', '-journal')
_WAL_HEADER_SIZE: Final = 32
_JOURNAL_HEADER_SIZE: Final = 28
_SHARED_MEMORY_BLOCK_SIZE: Final = 32768
_SHM_RESET_SIZE: Final = 3
_SHM_ALLOCATION_STEP: Final = 4096


class UnsupportedSQLiteError(RuntimeError):
    """The SQLite driver cannot safely maintain the library index."""


def _has_wal_reset_fix(version: tuple[int, ...]) -> bool:
    # SQLite documents two backports on https://sqlite.org/wal.html.
    return (
        version >= (3, 51, 3)
        or (3, 50, 7) <= version < (3, 51, 0)
        or (3, 44, 6) <= version < (3, 45, 0)
    )


def check_index_support() -> None:
    """Check the active SQLite runtime before creating or modifying an index."""
    version = dbapi2.sqlite_version_info
    if not _has_wal_reset_fix(version):
        current = '.'.join(map(str, version))
        message = (
            f'SQLite {current} lacks the WAL-reset fix. '
            'Reinstall Boosty Downloader with its pinned SQLite driver.'
        )
        raise UnsupportedSQLiteError(message)
    _check_extensions()


@cache
def _check_extensions() -> None:
    try:
        with closing(dbapi2.connect(':memory:')) as db:
            db.execute('CREATE VIRTUAL TABLE probe USING fts5(title)').close()
            db.execute("SELECT json_extract('[1]', '$[0]')").close()
    except dbapi2.DatabaseError as error:
        message = (
            'The library requires SQLite FTS5 and JSON functions. '
            'Reinstall Boosty Downloader with its pinned SQLite driver.'
        )
        raise UnsupportedSQLiteError(message) from error


def validate_index_path(path: Path) -> None:
    """Reject links, non-files and multiply-linked database or sidecar names."""
    for parent in reversed(path.parents):
        _validate_directory(parent)
    present = _validate_file(path) is not None
    for suffix in INDEX_SIDECAR_SUFFIXES:
        sidecar = path.with_name(path.name + suffix)
        info = _validate_file(sidecar)
        if info is None:
            continue
        if not present and not path.exists():
            message = 'Orphaned index sidecar. Choose a separate empty --cache-dir.'
            raise UnsafeIndexPathError(message)
        _check_sidecar_size(sidecar, suffix, info)


def _check_sidecar_size(path: Path, suffix: str, info: stat_result) -> None:
    if _possible_sidecar(suffix, info.st_size):
        return
    for delay in _sidecar_delays(suffix, info.st_size):
        sleep(delay)
        current = _validate_file(path)
        if current is None or _possible_sidecar(suffix, current.st_size):
            return
    message = f'Unrecognized {path.name}. Choose a separate empty --cache-dir.'
    raise UnsafeIndexPathError(message)


def _sidecar_delays(suffix: str, size: int) -> Iterator[float]:
    deadline = monotonic() + SQLITE_TIMEOUT_SECONDS
    yield from (0.001, 0.01, 0.05)
    # SQLite's Unix VFS resets shared memory to three bytes and extends it
    # in 4 KiB steps. A paused opener can leave either size visible.
    if suffix == '-shm' and (
        size == _SHM_RESET_SIZE or size % _SHM_ALLOCATION_STEP == 0
    ):
        while (remaining := deadline - monotonic()) > 0:
            yield min(remaining, 0.05)


def _possible_sidecar(suffix: str, size: int) -> bool:
    # A separate open/close of live SQLite files can revoke POSIX locks.
    if not size:
        return True
    if suffix == '-shm':
        return size % _SHARED_MEMORY_BLOCK_SIZE == 0
    if suffix == '-wal':
        return size >= _WAL_HEADER_SIZE
    return size >= _JOURNAL_HEADER_SIZE


def _validate_directory(path: Path) -> None:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if is_link(info) or not S_ISDIR(info.st_mode):
        message = f'Index parent must be an ordinary directory: {path}'
        raise UnsafeIndexPathError(message)


def _validate_file(path: Path) -> stat_result | None:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if is_link(info) or not S_ISREG(info.st_mode) or info.st_nlink > 1:
        message = f'Index must be an ordinary unshared file: {path}'
        raise UnsafeIndexPathError(message)
    return info


def require_unchanged_owner(connection: Connection) -> None:
    """Recheck the application ID verified when this connection was opened."""
    identifier = connection.exec_driver_sql('PRAGMA application_id').scalar_one()
    if identifier != connection.info['application_id']:
        message = 'Index ownership changed during a write session.'
        raise UnsafeIndexPathError(message)


def make_index_engine(path: Path, *, writable: bool) -> Engine:
    """Use explicitly scoped connections and transactions."""
    mode = 'rw' if writable else 'ro'
    uri = f'{database_uri(path)}?mode={mode}'

    def open_index() -> dbapi2.Connection:
        identity = check_physical_index(path)
        with ExitStack() as stack:
            connection = dbapi2.connect(uri, uri=True, timeout=SQLITE_TIMEOUT_SECONDS)
            stack.callback(connection.close)
            current = _validate_file(path)
            if current is None or not os.path.samestat(identity, current):
                message = 'Index replaced during open. Retry preparation.'
                raise UnsafeIndexPathError(message)
            stack.pop_all()
            return connection

    engine = create_engine(
        'sqlite+pysqlite://',
        module=dbapi2,
        creator=open_index,
        poolclass=NullPool,
        hide_parameters=True,
    )

    @event.listens_for(engine, 'connect')
    def configure(connection: dbapi2.Connection, record: ConnectionPoolEntry) -> None:
        connection.isolation_level = None
        with connection:
            connection.execute('PRAGMA foreign_keys=ON').close()
            record.info['application_id'] = require_index_owner(connection)
            if writable:
                connection.execute('PRAGMA journal_mode=WAL').close()
                connection.execute('PRAGMA synchronous=NORMAL').close()

    @event.listens_for(engine, 'begin')
    def begin(connection: Connection) -> None:
        connection.execute(text('BEGIN IMMEDIATE' if writable else 'BEGIN'))

    return engine
