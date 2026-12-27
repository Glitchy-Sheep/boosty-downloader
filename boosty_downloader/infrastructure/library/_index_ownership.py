"""Recognize disposable indexes before changing a database or its journal."""

from __future__ import annotations

from contextlib import closing, suppress
from enum import IntEnum
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Final

from sqlalchemy.exc import DBAPIError

from boosty_downloader.infrastructure.library._index_header import read_header
from boosty_downloader.infrastructure.library.sqlite_driver import database_uri, dbapi2
from boosty_downloader.infrastructure.media_publication import publish_completed_file

if TYPE_CHECKING:
    from os import stat_result


class _SQLiteErrorCode(IntEnum):
    corrupt = 11
    not_a_database = 26


_SQLITE_PRIMARY_CODE_MASK: Final = 0xFF
# SQLite reserves four bytes at offset 68 for the file format's application id.
_APPLICATION_ID: Final = b'BstY'
_ID_OFFSET: Final = 68
MARK_INDEX_SQL: Final = (
    f'PRAGMA application_id={int.from_bytes(_APPLICATION_ID, "big")}'
)
_UNRECOGNIZED: Final = (
    'Cannot identify index.db as a Boosty index. '
    'Keep the existing file and choose a separate empty --cache-dir.'
)


class UnsafeIndexPathError(ValueError):
    """Index maintenance could modify an unrelated filesystem object."""


def create_empty_index(path: Path) -> None:
    """Publish a marked, closed database only if the destination is still free."""
    with TemporaryDirectory(prefix='.index-create-', dir=path.parent) as directory:
        temporary = Path(directory) / path.name
        try:
            with closing(dbapi2.connect(temporary)) as database:
                database.execute(MARK_INDEX_SQL).close()
        except dbapi2.Error as error:
            # The first write is outside the engine but uses the same error handling.
            raise DBAPIError(None, None, error, hide_parameters=True) from error
        # A concurrent creator may win. The opened file must still prove ownership.
        with suppress(FileExistsError):
            publish_completed_file(temporary, path)


def is_corrupt_database(error: BaseException | None) -> bool:
    """Distinguish corrupt data from busy, inaccessible or full storage."""
    code = getattr(error, 'sqlite_errorcode', None)
    if isinstance(code, int):
        return code & _SQLITE_PRIMARY_CODE_MASK in set(_SQLiteErrorCode)
    return str(error) in {
        'file is not a database',
        'database disk image is malformed',
    }


def _physical_id(path: Path) -> bytes:
    header = read_header(path)
    if not header.startswith(b'SQLite format 3\x00'):
        raise UnsafeIndexPathError(_UNRECOGNIZED)
    return header[_ID_OFFSET:]


def check_physical_index(path: Path) -> stat_result:
    """Identify the main file before SQLite can open or create its journals."""
    try:
        identity = path.lstat()
        identifier = _physical_id(path)
    except OSError as error:
        message = 'unable to open database file'
        raise dbapi2.OperationalError(message) from error
    if identifier == bytes(4):
        _require_legacy_schema(path)
    elif identifier != _APPLICATION_ID:
        raise UnsafeIndexPathError(_UNRECOGNIZED)
    return identity


def _require_legacy_schema(path: Path) -> None:
    # A leftover WAL cannot prove ownership of an unmarked database. Failure
    # to identify the physical schema never authorizes corruption recovery.
    uri = f'{database_uri(path)}?mode=ro&immutable=1'
    try:
        with closing(dbapi2.connect(uri, uri=True)) as database:
            if not _is_legacy_index(database):
                raise UnsafeIndexPathError(_UNRECOGNIZED)
    except dbapi2.DatabaseError as error:
        raise UnsafeIndexPathError(_UNRECOGNIZED) from error


def require_index_owner(database: dbapi2.Connection) -> int:
    """Recognize legacy indexes only by their distinctive schema and metadata."""
    identifier = int(database.execute('PRAGMA application_id').fetchone()[0])
    if identifier == int.from_bytes(_APPLICATION_ID, 'big'):
        return identifier
    if identifier == 0 and _is_legacy_index(database):
        return identifier
    raise UnsafeIndexPathError(_UNRECOGNIZED)


def _is_legacy_index(database: dbapi2.Connection) -> bool:
    tables = {
        row[0]
        for row in database.execute(
            "SELECT name FROM sqlite_master WHERE type IN ('table', 'view', 'trigger') "
            "AND name NOT GLOB 'sqlite_*'"
        )
    }
    known = {'meta', 'authors', 'posts', 'media', 'post_tags', 'posts_fts'}
    shadows = {
        'posts_fts_config',
        'posts_fts_content',
        'posts_fts_data',
        'posts_fts_docsize',
        'posts_fts_idx',
    }
    if not known <= tables <= known | shadows:
        return False
    search = database.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='posts_fts'"
    ).fetchone()
    if not search or 'using fts5(' not in search[0].lower():
        return False
    required = {
        'meta': {'id', 'schema_version', 'library_root'},
        'authors': {'author', 'author_json_mtime_ns', 'locked_json_mtime_ns'},
        'posts': {'author', 'post_id', 'post_json_mtime_ns', 'viewer_json_mtime_ns'},
        'media': {'author', 'post_id', 'media_id', 'post_row_id', 'playback_position'},
        'post_tags': {'post_row_id', 'tag'},
    }
    for table, names in required.items():
        rows = database.execute('SELECT name FROM pragma_table_info(?)', (table,))
        if not names.issubset({row[0] for row in rows}):
            return False
    return (
        database.execute(
            'SELECT 1 FROM meta WHERE id=1 AND schema_version>0 '
            "AND typeof(schema_version)='integer' AND length(library_root)>0"
        ).fetchone()
        is not None
    )


def require_owned_header(path: Path) -> None:
    """Corruption can prevent even PRAGMA application_id from reading page one."""
    if _physical_id(path) != _APPLICATION_ID:
        raise UnsafeIndexPathError(_UNRECOGNIZED)
