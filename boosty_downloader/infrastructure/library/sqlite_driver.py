"""Use one SQLite runtime for the index, SQLAlchemy and search tokenization."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    # sqlean.py implements the sqlite3 API without shipping type annotations.
    from sqlite3 import dbapi2
else:
    from sqlean import dbapi2

__all__ = ['dbapi2']
