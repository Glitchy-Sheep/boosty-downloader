"""Disposable HTTP metadata for each locally saved author image."""

from __future__ import annotations

from contextlib import suppress
from email.utils import formatdate, parsedate_to_datetime
from hashlib import sha256
from stat import S_ISREG
from time import time
from typing import TYPE_CHECKING, Final

from pydantic import BaseModel, ConfigDict, Field

from boosty_downloader.infrastructure.library._atomic_write import write_atomically
from boosty_downloader.infrastructure.library._media_paths import is_link

if TYPE_CHECKING:
    from pathlib import Path

    from aiohttp import ClientResponse


_MAX_RECORD_BYTES: Final = 4096


class CachedImage(BaseModel):
    """A URL fingerprint and validators bound to one published file."""

    model_config = ConfigDict(strict=True, frozen=True, extra='forbid')

    url_digest: str
    filename: str = Field(pattern=r'^(avatar|cover)(\.[a-zA-Z0-9_-]+)?$')
    size: int = Field(gt=0)
    modified_ns: int
    max_age: int = Field(ge=0, le=2**31 - 1)
    fresh_until: int
    etag: str | None = Field(pattern=r'^(W/)?"[!#-~]{0,512}"$')
    last_modified: int | None = Field(ge=0, le=253402300799)

    @property
    def fresh(self) -> bool:
        return 0 < self.fresh_until - time() <= self.max_age

    @property
    def validators(self) -> dict[str, str]:
        headers: dict[str, str] = {}
        if self.etag:
            headers['If-None-Match'] = self.etag
        if self.last_modified is not None:
            headers['If-Modified-Since'] = formatdate(self.last_modified, usegmt=True)
        return headers

    def matches(self, folder: Path) -> bool:
        try:
            info = (folder / self.filename).lstat()
        except OSError:
            return False
        return (
            S_ISREG(info.st_mode)
            and not is_link(info)
            and info.st_size == self.size
            and info.st_mtime_ns == self.modified_ns
        )


def _digest(url: str) -> str:
    # Query strings can carry both version identifiers and access tokens.
    return sha256(url.encode()).hexdigest()


def _read_record(path: Path) -> CachedImage | None:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if is_link(info) or not S_ISREG(info.st_mode) or info.st_size > _MAX_RECORD_BYTES:
        message = 'Not an author image cache record'
        raise ValueError(message)
    return CachedImage.model_validate_json(path.read_bytes())


def read_cached_image(folder: Path, role: str, url: str) -> CachedImage | None:
    """Ignore absent or invalid metadata and let the caller download the image."""
    try:
        entry = _read_record(folder / f'{role}.http.json')
    except (OSError, ValueError):
        return None
    if (
        not entry
        or entry.filename.partition('.')[0] != role
        or entry.url_digest != _digest(url)
    ):
        return None
    return entry if entry.matches(folder) else None


def _timestamp(value: str | None) -> int | None:
    if not value:
        return None
    try:
        date = parsedate_to_datetime(value)
        return int(date.timestamp()) if date.tzinfo else None
    except (OSError, ValueError, OverflowError):
        return None


def _max_age(parts: list[str], previous: CachedImage | None) -> int:
    # A 304 often omits Cache-Control and renews the original lifetime.
    if not parts and previous:
        return previous.max_age
    if any(part.partition('=')[0] == 'no-cache' for part in parts):
        return 0
    limits = [
        part.removeprefix('max-age=').strip('"')
        for part in parts
        if part.startswith('max-age=')
    ]
    if len(limits) != 1 or not limits[0].isdecimal():
        return 0
    return int(limits[0])


def _fresh_until(response: ClientResponse, max_age: int) -> int:
    age = response.headers.get('Age', '0')
    if not max_age or not age.isdecimal():
        return 0
    now = int(time())
    date = _timestamp(response.headers.get('Date'))
    return min(now - int(age), date if date is not None else now) + max_age


def remember_image(
    path: Path, url: str, response: ClientResponse, previous: CachedImage | None = None
) -> None:
    """Keep cache failures independent of the published artwork."""
    cache = path.with_suffix('.http.json')
    with suppress(OSError, ValueError):
        # A foreign file at the cache path must survive a successful download.
        existing = _read_record(cache)
        if existing and existing.filename.partition('.')[0] != path.stem:
            return
        controls = ','.join(response.headers.getall('Cache-Control', []))
        parts = [part.strip().lower() for part in controls.split(',') if part.strip()]
        if 'no-store' in parts or response.headers.get('Vary') == '*':
            if existing:
                cache.unlink(missing_ok=True)
            return
        max_age = _max_age(parts, previous)
        modified = _timestamp(response.headers.get('Last-Modified'))
        info = path.lstat()
        entry = CachedImage(
            url_digest=_digest(url),
            filename=path.name,
            size=info.st_size,
            modified_ns=info.st_mtime_ns,
            max_age=max_age,
            fresh_until=_fresh_until(response, max_age),
            etag=response.headers.get('ETag', previous.etag if previous else None),
            last_modified=previous.last_modified
            if previous and modified is None
            else modified,
        )
        if entry.validators or entry.fresh:
            write_atomically(cache, entry.model_dump_json().encode())
        elif existing:
            cache.unlink(missing_ok=True)
