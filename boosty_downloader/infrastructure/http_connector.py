"""Separate certificate refusals from retryable connection errors."""

from __future__ import annotations

from typing import TYPE_CHECKING

from aiohttp import ClientConnectorCertificateError, ClientError, TCPConnector

if TYPE_CHECKING:
    from aiohttp import ClientRequest, ClientTimeout
    from aiohttp.connector import Connection
    from aiohttp.tracing import Trace


class CertificateVerificationError(ClientError):
    """The peer's certificate failed verification. Retrying cannot establish trust."""

    def __init__(self, host: str) -> None:
        self.host = host
        super().__init__(verification_failure_message(host))


def verification_failure_message(host: str) -> str:
    """Identify the failing host without including signed URLs."""
    return (
        f'TLS certificate verification failed for {host}. '
        'Check the system clock and trusted CA certificates.'
    )


class DownloadConnector(TCPConnector):
    """Keep TLS verification failures outside aiohttp-retry's connection retries."""

    async def connect(
        self, req: ClientRequest, traces: list[Trace], timeout: ClientTimeout
    ) -> Connection:
        try:
            return await super().connect(req, traces=traces, timeout=timeout)
        except ClientConnectorCertificateError as error:
            raise CertificateVerificationError(error.host) from error
