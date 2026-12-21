"""Recognize disposable indexes before changing a database or its journal."""

from __future__ import annotations

from contextlib import closing, suppress
from enum import IntEnum
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Final

from sqlalchemy.exc import DBAPIError

from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2
from boosty_downloader.infrastructure.media_publication import publish_completed_file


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


def check_physical_index(path: Path) -> None:
    """Identify the main file without reading a stale WAL or creating shared memory."""
    uri = f'{path.as_uri()}?mode=ro&immutable=1'
    try:
        with closing(dbapi2.connect(uri, uri=True)) as database:
            require_index_owner(database)
    except dbapi2.DatabaseError as error:
        if is_corrupt_database(error):
            require_owned_header(path)
        raise


def require_index_owner(database: dbapi2.Connection) -> None:
    """Recognize legacy indexes only by their distinctive schema and metadata."""
    identifier = database.execute('PRAGMA application_id').fetchone()[0]
    if identifier == int.from_bytes(_APPLICATION_ID, 'big'):
        return
    if identifier == 0 and _is_legacy_index(database):
        return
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
    with path.open('rb') as stream:
        header = stream.read(_ID_OFFSET + len(_APPLICATION_ID))
    if (
        not header.startswith(b'SQLite format 3\x00')
        or header[_ID_OFFSET:] != _APPLICATION_ID
    ):
        raise UnsafeIndexPathError(_UNRECOGNIZED)
