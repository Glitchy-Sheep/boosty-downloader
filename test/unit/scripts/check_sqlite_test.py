from __future__ import annotations

import check_sqlite
import pytest

from boosty_downloader.infrastructure.library._index_engine import (
    UnsupportedSQLiteError,
)
from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2


@pytest.mark.parametrize(
    'version',
    [(3, 44, 5), (3, 45, 0), (3, 49, 2), (3, 50, 4), (3, 50, 6), (3, 51, 2)],
)
def test_rejects_builds_without_documented_wal_fix(
    version: tuple[int, int, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(dbapi2, 'sqlite_version_info', version)
    with pytest.raises(SystemExit, match='WAL-reset') as failure:
        check_sqlite.main()
    assert '.'.join(map(str, version)) in str(failure.value)


@pytest.mark.parametrize(
    'version',
    [(3, 44, 6), (3, 50, 7), (3, 51, 3), (3, 52, 0), (3, 53, 4)],
)
def test_accepts_fixed_releases_including_backports(
    version: tuple[int, int, int],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr(dbapi2, 'sqlite_version_info', version)
    check_sqlite.main()
    output = capsys.readouterr().out
    assert 'Python' in output
    assert 'SQLite ' + '.'.join(map(str, version)) in output


def test_reports_missing_index_features_even_on_recent_sqlite(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def missing_fts() -> None:
        message = 'SQLite FTS5 unavailable'
        raise UnsupportedSQLiteError(message)

    monkeypatch.setattr(dbapi2, 'sqlite_version_info', (3, 53, 4))
    monkeypatch.setattr(check_sqlite, 'check_index_support', missing_fts)
    with pytest.raises(SystemExit, match='SQLite FTS5 unavailable'):
        check_sqlite.main()
