"""Database files for ownership and damaged-index tests."""

from __future__ import annotations

from contextlib import closing
from typing import TYPE_CHECKING

from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2

if TYPE_CHECKING:
    from pathlib import Path


def foreign_database(path: Path) -> bytes:
    """An unrelated application owns this database and its version table."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(dbapi2.connect(path)) as db, db:
        db.execute(
            'CREATE TABLE meta (id INTEGER, schema_version INTEGER, library_root TEXT)'
        )
        db.execute("INSERT INTO meta VALUES (1, 5, '/other')")
        db.execute('CREATE TABLE personal_notes (message TEXT)')
        db.execute("INSERT INTO personal_notes VALUES ('keep this row')")
    return path.read_bytes()


def damage_index(path: Path) -> bytes:
    """Truncate a real index after the first page, preserving its ownership mark."""
    with closing(dbapi2.connect(path)) as db:
        page_size = db.execute('PRAGMA page_size').fetchone()[0]
        db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
    with path.open('r+b') as handle:
        handle.truncate(page_size)
    return path.read_bytes()
