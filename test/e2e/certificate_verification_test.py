"""Certificate failures and transient network errors have different retry budgets."""

from __future__ import annotations

import ssl
from typing import TYPE_CHECKING
from unittest.mock import Mock

import aiohttp
import pytest

from boosty_downloader.cli.composition_root import (
    DEFAULT_RETRY_OPTIONS,
    AppSettings,
    open_app,
)
from boosty_downloader.domain.download_failure import DownloadFailure
from boosty_downloader.infrastructure.boosty_api.core.client import (
    BoostyAPITransportError,
)
from boosty_downloader.infrastructure.file_downloader import (
    DownloadError,
    open_download_response,
)
from boosty_downloader.infrastructure.loggers.base import RichLogger

if TYPE_CHECKING:
    from pathlib import Path
    from typing import NoReturn


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> AppSettings:
    monkeypatch.setattr(DEFAULT_RETRY_OPTIONS, 'get_timeout', Mock(return_value=0))
    return AppSettings('author', tmp_path / 'author', 'Bearer test', 'session=fake')


async def test_certificate_failure_skips_both_retry_layers_and_hides_signed_urls(
    settings: AppSettings, monkeypatch: pytest.MonkeyPatch
) -> None:
    hosts: list[str] = []

    async def reject(
        _connector: aiohttp.TCPConnector, req: aiohttp.ClientRequest, **_kwargs: object
    ) -> NoReturn:
        hosts.append(req.host)
        cause = ssl.SSLCertVerificationError(1, 'untrusted')
        raise aiohttp.ClientConnectorCertificateError(req.connection_key, cause)

    monkeypatch.setattr(aiohttp.TCPConnector, 'connect', reject)
    async with open_app(
        settings, request_delay_seconds=0, logger=RichLogger('certificate-test')
    ) as app:
        with pytest.raises(BoostyAPITransportError, match='certificate verification'):
            await app.api.get_blog_info('author')
        assert len(hosts) == 1
        with pytest.raises(aiohttp.ClientError, match='certificate verification'):
            await app.api.get_author_posts('author', limit=1)
        assert len(hosts) == 2
        url = 'https://cdn.example/video?signature=private'
        with pytest.raises(DownloadError) as caught:
            async with open_download_response(app.media_http, url):
                pytest.fail('A rejected certificate cannot return an HTTP response')
        assert hosts[2:] == ['cdn.example']
        assert caught.value.failure is DownloadFailure.blocked
        assert 'certificate verification failed for cdn.example' in caught.value.message
        assert 'private' not in caught.value.message


async def test_transient_connection_failure_keeps_transport_retries(
    settings: AppSettings, monkeypatch: pytest.MonkeyPatch
) -> None:
    attempts = 0

    async def disconnect(
        _connector: aiohttp.TCPConnector, req: aiohttp.ClientRequest, **_kwargs: object
    ) -> NoReturn:
        nonlocal attempts
        attempts += 1
        raise aiohttp.ClientConnectorError(req.connection_key, ConnectionResetError())

    monkeypatch.setattr(aiohttp.TCPConnector, 'connect', disconnect)
    async with open_app(
        settings, request_delay_seconds=0, logger=RichLogger('connection-test')
    ) as app:
        with pytest.raises(DownloadError) as caught:
            async with open_download_response(
                app.media_http, 'https://cdn.example/video'
            ):
                pytest.fail('Disconnected')
        assert attempts == DEFAULT_RETRY_OPTIONS.attempts
        assert caught.value.failure is DownloadFailure.transient
