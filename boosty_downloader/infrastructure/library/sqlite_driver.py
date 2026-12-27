"""Use one SQLite runtime for the index, SQLAlchemy and search tokenization."""

from __future__ import annotations

from typing import TYPE_CHECKING
from urllib.parse import quote

if TYPE_CHECKING:
    from pathlib import Path

    # sqlean.py implements the sqlite3 API without shipping type annotations.
    from sqlite3 import dbapi2
else:
    from sqlean import dbapi2

__all__ = ['database_uri', 'dbapi2']


def database_uri(path: Path) -> str:
    """Keep the Windows extended prefix intact when SQLite parses URI options."""
    if path.drive.startswith('\\\\?\\'):
        # Path.as_uri() strips the prefix or treats '?' as a network host.
        return 'file:' + quote(str(path), safe=':')
    return path.as_uri()
