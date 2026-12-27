"""Only writable downloads prepare an index, at the configured library-wide path."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from rich.markup import escape

from boosty_downloader.cli.composition_root import (
    AppSettings,
    load_settings,
    open_app,
    resolve_index_path,
)
from boosty_downloader.cli.console_progress_reporter import ConsoleProgressReporter
from boosty_downloader.domain.stored_post import AuthorInfo
from boosty_downloader.infrastructure.library import index as index_module
from boosty_downloader.infrastructure.library.index import IndexStatus, LibraryIndex
from boosty_downloader.infrastructure.library.indexed_post_store import (
    IndexedJsonPostStore,
)
from boosty_downloader.infrastructure.library.library_format import initialize_library
from boosty_downloader.infrastructure.library.post_store import JsonPostStore
from boosty_downloader.infrastructure.loggers.base import RichLogger

if TYPE_CHECKING:
    from sqlalchemy import Connection


@pytest.mark.parametrize(
    ('configured_cache', 'cli_cache', 'selected_cache'),
    [
        (None, None, None),
        ('configured-cache', None, 'configured-cache'),
        (None, 'cli-cache', 'cli-cache'),
        ('configured-cache', 'cli-cache', 'cli-cache'),
    ],
)
def test_index_directory_precedence_selects_one_library_index(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    configured_cache: str | None,
    cli_cache: str | None,
    selected_cache: str | None,
) -> None:
    monkeypatch.chdir(tmp_path)
    config = tmp_path / 'config.yaml'
    settings_data = {'target_directory': 'configured-library'}
    if configured_cache is not None:
        settings_data['cache_directory'] = configured_cache
    config.write_text(
        json.dumps(
            {
                'auth': {'cookie': 'session=test', 'auth_header': 'Bearer test'},
                'downloading_settings': settings_data,
            }
        ),
        encoding='utf-8',
    )
    cli_directory = Path(cli_cache) if cli_cache is not None else None

    settings = load_settings(
        username='writer',
        config_path=config,
        destination_directory=Path('selected-library'),
        cache_directory=cli_directory,
    )

    assert settings.library_root == tmp_path / 'selected-library'
    expected_index = (
        tmp_path / selected_cache / 'index.db' if selected_cache is not None else None
    )
    assert settings.index_path == expected_index
    assert (
        resolve_index_path(config_path=config, cache_directory=cli_directory)
        == expected_index
    )
    assert list(tmp_path.iterdir()) == [config]


def _settings(root: Path, *, index_path: Path | None) -> AppSettings:
    return AppSettings(
        author_name='writer',
        destination_dir=root / 'writer',
        auth_header='Bearer test',
        cookie='session=test',
        index_path=index_path,
    )


async def test_app_default_does_not_prepare_or_create_a_library(
    tmp_path: Path,
) -> None:
    root = tmp_path / 'library'
    cache = tmp_path / 'cache'
    settings = _settings(root, index_path=cache / 'index.db')

    async with open_app(
        settings, request_delay_seconds=0, logger=RichLogger('index-default-test')
    ) as app:
        assert isinstance(app.post_store, JsonPostStore)
        assert not root.exists()
        assert not cache.exists()

    assert not root.exists()
    assert not cache.exists()


@pytest.mark.parametrize('external_cache', [False, True])
async def test_writable_app_prepares_the_selected_index_before_returning(
    tmp_path: Path, *, external_cache: bool
) -> None:
    root = tmp_path / 'library'
    initialize_library(root)
    index_path = tmp_path / 'cache' / 'index.db' if external_cache else None
    settings = _settings(root, index_path=index_path)
    expected_path = index_path or root / '.boosty-downloader' / 'index.db'

    async with open_app(
        settings,
        request_delay_seconds=0,
        logger=RichLogger('index-writable-test'),
        update_index=True,
    ) as app:
        assert isinstance(app.post_store, IndexedJsonPostStore)
        assert expected_path.is_file()
        assert LibraryIndex(root, index_path=index_path).status() is IndexStatus.current
        assert not (root / 'writer').exists()
        if external_cache:
            assert not (root / '.boosty-downloader' / 'index.db').exists()
            assert not (expected_path.parent / 'writer').exists()


async def test_writable_app_shares_the_index_writer_until_exit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = tmp_path / 'library'
    initialize_library(root)
    index = LibraryIndex(root)
    index.ensure()
    engine = index_module._engine(index.path, writable=True)
    connections: list[Connection] = []
    connect = engine.connect

    def open_writer() -> Connection:
        connection = connect()
        connections.append(connection)
        return connection

    monkeypatch.setattr(engine, 'connect', open_writer)
    async with open_app(
        _settings(root, index_path=None),
        request_delay_seconds=0,
        logger=RichLogger('index-reuse-test'),
        update_index=True,
    ) as app:
        for title in ('First', 'Second'):
            app.post_store.save_author(
                AuthorInfo('writer', datetime.now(timezone.utc), title=title)
            )
            assert len(connections) == 1
            assert not connections[0].closed
            assert not connections[0].in_transaction()
    assert connections[0].closed


async def test_index_warning_keeps_brackets_in_paths_literal(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = tmp_path / 'library'
    initialize_library(root)
    index_path = tmp_path / 'cache[red]' / 'index.db'
    index_path.mkdir(parents=True)
    warnings: list[str] = []

    def record_warning(_reporter: ConsoleProgressReporter, message: str) -> None:
        warnings.append(message)

    monkeypatch.setattr(ConsoleProgressReporter, 'warn', record_warning)
    async with open_app(
        _settings(root, index_path=index_path),
        request_delay_seconds=0,
        logger=RichLogger('index-warning-test'),
        update_index=True,
    ) as app:
        assert isinstance(app.post_store, IndexedJsonPostStore)

    assert len(warnings) == 1
    assert escape(str(index_path)) in warnings[0]
    assert index_path.is_dir()
