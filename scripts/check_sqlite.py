"""Verify the SQLite runtime used for concurrent viewer and download tests."""

from __future__ import annotations

from platform import python_version

from boosty_downloader.infrastructure.library._index_engine import (
    UnsupportedSQLiteError,
    check_index_support,
)
from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2


def main() -> None:
    """Check the index driver before exercising concurrent writers."""
    version = dbapi2.sqlite_version_info
    runtime = f'Python {python_version()} with SQLite {".".join(map(str, version))}'
    try:
        check_index_support()
    except UnsupportedSQLiteError as error:
        message = f'{runtime}. {error}'
        raise SystemExit(message) from error
    print(f'{runtime} supports the library index and concurrent WAL tests.')


if __name__ == '__main__':
    main()
