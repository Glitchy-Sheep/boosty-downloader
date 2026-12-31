"""Manager for downloading external videos (e.g., YouTube, Vimeo) with progress reporting."""
# ruff: noqa: I001

from __future__ import annotations

import contextlib
import sys
from collections.abc import Callable
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING, Any, ClassVar, cast

from yt_dlp.networking.exceptions import HTTPError
from yt_dlp.YoutubeDL import YoutubeDL
from yt_dlp.utils import DownloadError, ExtractorError

from boosty_downloader.infrastructure.external_videos_downloader.prepared_video import (
    CaptureFinalFilePP,
    PreparedExternalVideo,
    UnverifiedHlsError,
)
from boosty_downloader.infrastructure.external_videos_downloader.reserved_download import (
    EmptyVideoOutputError,
    download_reserved_video,
)
from boosty_downloader.infrastructure.path_sanitizer import (
    compose_filename,
    MAX_NAME_BYTES,
    sanitize_filename,
)

if TYPE_CHECKING:
    from boosty_downloader.infrastructure.media_publication import PublishedFile
    from boosty_downloader.infrastructure.media_transfer import ReserveMediaPath

# yt-dlp appends the real extension to the template ('.webm', '.mp4', ...):
# the title byte budget leaves room for it.
_EXTENSION_RESERVE_BYTES = 8

YtDlOptions = dict[str, Any]
ExternalVideoDownloadProgressHook = Callable[['ExternalVideoDownloadStatus'], None]


class ExtVideoError(Exception):
    """Base class for external video download errors."""

    def __init__(self, url: str | None = None) -> None:
        super().__init__(url or '')
        self.video_url = url


class ExtVideoInfoError(ExtVideoError):
    """Raised when video information (e.g., title) cannot be extracted."""


class ExtVideoDownloadError(ExtVideoError):
    """Raised when the video download fails."""


class ExtVideoInterruptedByUserError(ExtVideoError):
    """Raised when the user interrupts the download (Ctrl+C)."""


class ExtVideoUnavailableError(ExtVideoError):
    """A missing or unsupported video that cannot be retried in this run."""

    def __init__(self, url: str, reason: str) -> None:
        super().__init__(url)
        self.reason = reason


# Answers of the video page that mean the video is gone, not the network.
_GONE_STATUSES = frozenset({HTTPStatus.NOT_FOUND, HTTPStatus.GONE})


def _unavailable_reason(error: DownloadError) -> str | None:
    """Report a site refusal or unsupported format once per run."""
    original = error.exc_info[1] if error.exc_info else None
    if isinstance(original, HTTPError) and original.status in _GONE_STATUSES:
        return str(original)
    if isinstance(original, ExtractorError) and original.expected:
        return original.orig_msg
    return None


def _failure(
    error: DownloadError, url: str, transient: type[ExtVideoError]
) -> ExtVideoError:
    """Keep transient failures eligible for a retry."""
    reason = _unavailable_reason(error)
    if reason is not None:
        return ExtVideoUnavailableError(url, reason)
    return transient(url)


@dataclass(slots=True)
class ExternalVideoDownloadStatus:
    """Status payload for reporting external video download progress."""

    name: str
    total_bytes: int | None
    downloaded_bytes: int | None
    speed: float | None
    percentage: float
    delta_bytes: int


@dataclass(slots=True)
class _HookState:
    """Internal state holder for tracking the status of an external video download."""

    last_downloaded: int = 0


class _SilentLogger:
    """
    Silly hack for yt-dlp to supress any noisy logging output.

    For logging use ExternalVideoDownloadStatus with progress callback.
    And for errors use the downloader exceptions.
    """

    def debug(self, msg: str) -> None:
        pass

    def info(self, msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        pass

    def error(self, msg: str) -> None:
        pass

    def critical(self, msg: str) -> None:
        pass


class ExternalVideosDownloader:
    """Manager for downloading external videos (YouTube, Vimeo) with a 720p preference."""

    # Prefer 720p when available, otherwise choose the best >720
    _default_ydl_options: ClassVar[YtDlOptions] = {
        'format': 'bv*[height=720]+ba/bv*[height>720]+ba/bv*+ba/b',
        'quiet': True,
        'no_warnings': True,
        'no_color': True,
        'noprogress': True,  # Use progress hook instead
        'logger': _SilentLogger(),  # Suppress noisy error logging
    }

    def prepare_video(self, url: str) -> PreparedExternalVideo:
        """Resolve one video's metadata without creating media output."""
        info = self._probe_video(url)
        title = info.get('title')
        if (
            not isinstance(title, str)
            or not title.strip()
            or info.get('_type', 'video') != 'video'
            or info.get('additional_urls')
        ):
            raise ExtVideoInfoError(url)
        clean_title = self._sanitize_title(title)
        extension = info.get('ext') or 'mp4'
        if not isinstance(extension, str) or sanitize_filename(extension) != extension:
            raise ExtVideoInfoError(url)
        filename = compose_filename(clean_title, extension=f'.{extension}')
        return PreparedExternalVideo(url, clean_title, filename, info)

    def download_prepared(
        self,
        prepared: PreparedExternalVideo,
        directory: Path,
        progress_hook: ExternalVideoDownloadProgressHook | None = None,
    ) -> Path:
        """Process resolved metadata and return the actual postprocessed output."""
        outtmpl = self._build_outtmpl(directory, prepared.title)
        capture = CaptureFinalFilePP()
        options = self._prepared_options(outtmpl, progress_hook, capture)
        try:
            with YoutubeDL(params=cast('Any', options)) as ydl:
                ydl.add_post_processor(capture, when='after_move')
                prepared.process(ydl)
        except UnverifiedHlsError as error:
            failure = ExtVideoUnavailableError(prepared.url, str(error))
            cause = error
        except KeyboardInterrupt as error:
            failure = ExtVideoInterruptedByUserError(prepared.url)
            cause = KeyboardInterrupt(*error.args) if sys.platform == 'win32' else error
        except DownloadError as error:
            failure = _failure(error, prepared.url, ExtVideoDownloadError)
            cause = DownloadError(str(error)) if sys.platform == 'win32' else error
        else:
            if capture.path is None:
                raise ExtVideoDownloadError(prepared.url)
            return capture.path

        # Windows needs the fragment writer released before cleanup. Raising
        # outside the handler keeps the original traceback out of __context__.
        raise failure from cause

    def _prepared_options(
        self,
        outtmpl: str,
        progress_hook: ExternalVideoDownloadProgressHook | None,
        capture: CaptureFinalFilePP,
    ) -> YtDlOptions:
        return {
            **self._default_ydl_options,
            'cachedir': False,
            'noplaylist': True,
            # A missing segment can leave the duration of a recording unchanged.
            'external_downloader': {'m3u8': 'native'},
            'skip_unavailable_fragments': False,
            'fragment_retries': 1,
            # Reject a declared empty segment before yt-dlp starts reading it.
            'min_filesize': 1,
            'external_downloader_args': {'ffmpeg_i': ['-xerror']},
            'outtmpl': outtmpl,
            'progress_hooks': [
                capture.observe_fragment,
                self._make_progress_hook(outtmpl, progress_hook, _HookState()),
            ],
        }

    async def download_reserved_video(
        self,
        url: str,
        reserve: ReserveMediaPath,
        progress_hook: ExternalVideoDownloadProgressHook | None = None,
    ) -> PublishedFile:
        """Reserve on the event loop and publish only a stopped worker's output."""
        try:
            return await download_reserved_video(self, url, reserve, progress_hook)
        except EmptyVideoOutputError as error:
            raise ExtVideoDownloadError(url) from error

    def _probe_video(self, url: str) -> dict[str, Any]:
        # Extract metadata without downloading to validate and fetch title/ext.
        try:
            opts = {
                **self._default_ydl_options,
                'skip_download': True,
                'noplaylist': True,
            }
            with YoutubeDL(cast('Any', opts)) as ydl:
                raw = cast('Any', ydl).extract_info(url, download=False)
        except DownloadError as e:
            raise _failure(e, url, ExtVideoInfoError) from e

        if not isinstance(raw, dict):
            raise ExtVideoInfoError(url)
        return cast('dict[str, Any]', raw)

    @staticmethod
    def _sanitize_title(text: str) -> str:
        # Cross-platform safe subset, capped so the appended extension fits.
        safe = ''.join(ch for ch in text if ch.isalnum() or ch == ' ')
        return sanitize_filename(
            safe, max_bytes=MAX_NAME_BYTES - _EXTENSION_RESERVE_BYTES
        )

    @staticmethod
    def _build_outtmpl(destination_directory: Path, title: str) -> str:
        return str(destination_directory / f'{title}.%(ext)s')

    def _make_progress_hook(
        self,
        outtmpl: str,
        user_hook: ExternalVideoDownloadProgressHook | None,
        state: _HookState,
    ) -> Callable[[dict[str, Any]], None]:
        def _hook(d: dict[str, Any]) -> None:
            filename = d.get('filename') or d.get('tmpfilename') or outtmpl
            name = Path(str(filename)).name

            total = d.get('total_bytes') or d.get('total_bytes_estimate')
            downloaded = d.get('downloaded_bytes')
            speed = d.get('speed')

            total_i = int(total) if isinstance(total, (int, float)) else None
            downloaded_i = (
                int(downloaded) if isinstance(downloaded, (int, float)) else None
            )
            speed_f = float(speed) if isinstance(speed, (int, float)) else None

            if total_i and downloaded_i is not None and total_i > 0:
                percentage = (downloaded_i / total_i) * 100.0
            else:
                percentage = 0.0

            if downloaded_i is not None:
                delta = downloaded_i - state.last_downloaded
                state.last_downloaded = downloaded_i
            else:
                delta = 0

            status_payload = ExternalVideoDownloadStatus(
                name=name,
                total_bytes=total_i,
                downloaded_bytes=downloaded_i,
                speed=speed_f,
                percentage=percentage,
                delta_bytes=delta,
            )

            if user_hook is not None:
                with contextlib.suppress(Exception):
                    user_hook(status_payload)

        return _hook
