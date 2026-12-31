"""Readable outcomes for offline library maintenance commands."""

from __future__ import annotations

from typing import TYPE_CHECKING

from rich.markup import escape
from sqlalchemy.exc import SQLAlchemyError, StatementError

from boosty_downloader.cli.views.text import plural
from boosty_downloader.domain.library_paths import library_path_names
from boosty_downloader.infrastructure.library._index_engine import (
    UnsupportedSQLiteError,
)
from boosty_downloader.infrastructure.library.errors import (
    InvalidAuthorRecordError,
    InvalidPostRecordError,
    InvalidViewerRecordError,
    UnsupportedAuthorSchemaError,
    UnsupportedPostSchemaError,
    UnsupportedViewerSchemaError,
)

if TYPE_CHECKING:
    from pathlib import Path


def render_reindex_result(*, authors: int, posts: int, path: Path) -> str:
    """Show the complete rebuild counts and the selected index filename."""
    return (
        f'Rebuilt library index: {plural(authors, "author")}, {plural(posts, "post")}. '
        f'Index: [bold]{escape(library_path_names(path).standard)}[/bold]'
    )


def library_failure_reason(error: Exception) -> str:
    """Describe the affected data without printing SQL or bound values."""
    if isinstance(
        error,
        (
            UnsupportedPostSchemaError,
            UnsupportedAuthorSchemaError,
            UnsupportedViewerSchemaError,
        ),
    ):
        return f'{error}. Open this library with a compatible version of Boosty Downloader.'
    if isinstance(
        error,
        (InvalidPostRecordError, InvalidViewerRecordError, InvalidAuthorRecordError),
    ):
        return f'{error}. Restore the indicated record from a backup, then retry.'
    if isinstance(error, SQLAlchemyError):
        if (
            isinstance(error, StatementError)
            and isinstance(error.orig, OSError)
            and error.statement is None
            and error.params is None
        ):
            return str(error.orig)
        if isinstance(error, StatementError) and str(error.orig) in {
            'database is locked',
            'database or disk is full',
            'unable to open database file',
            'attempt to write a readonly database',
        }:
            return str(error.orig)
        return 'SQLite could not prepare the library index'
    return str(error)


def render_reindex_failure(*, path: Path, reason: str | Exception) -> str:
    """Keep record errors literal and suggest moving the cache only when relevant."""
    location = escape(library_path_names(path).standard)
    prefix = f'Cannot rebuild library index at {location}: '
    detail = library_failure_reason(reason) if isinstance(reason, Exception) else reason
    if isinstance(
        reason,
        (
            InvalidPostRecordError,
            InvalidViewerRecordError,
            InvalidAuthorRecordError,
            UnsupportedSQLiteError,
        ),
    ):
        return prefix + escape(detail)
    return (
        f'{prefix}{escape(detail)}. '
        'Check the saved records and cache directory permissions, or use '
        '--cache-dir with a writable local folder.'
    )


def render_index_failure(reason: str) -> str:
    """Explain recovery of a disposable index without touching saved content."""
    return (
        f'Library index error: {escape(reason)}. '
        'Fix the index location or permissions, then run [bold]reindex[/bold] '
        'with the same library and cache options. Saved post records and media '
        'are preserved.'
    )
