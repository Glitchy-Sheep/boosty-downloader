"""
Adapt media names, progress and transport errors for the post executor.

The post owner persists destinations. Each transport owns temporary output and publishes only completed files.
"""

from __future__ import annotations

from asyncio import CancelledError
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from yarl import URL

from boosty_downloader.domain.download_failure import DownloadFailure
from boosty_downloader.domain.post_data_chunks import PostDataChunkFile
from boosty_downloader.infrastructure.external_videos_downloader.external_videos_downloader import (
    ExtVideoError,
    ExtVideoInfoError,
    ExtVideoInterruptedByUserError,
    ExtVideoUnavailableError,
)
from boosty_downloader.infrastructure.file_downloader import (
    DownloadCancelledError,
    DownloadError,
    DownloadIOFailureError,
    ReservedDownloadFileConfig,
    download_reserved_file,
)
from boosty_downloader.infrastructure.media_filenames import boosty_video_filename

if TYPE_CHECKING:
    from pathlib import Path

    from aiohttp_retry import RetryClient

    from boosty_downloader.domain.post_data_chunks import (
        PostDataChunkAudio,
        PostDataChunkBoostyVideo,
        PostDataChunkExternalVideo,
        PostDataChunkImage,
    )
    from boosty_downloader.infrastructure.external_videos_downloader.external_videos_downloader import (
        ExternalVideoDownloadStatus,
        ExternalVideosDownloader,
    )
    from boosty_downloader.infrastructure.file_downloader import DownloadingStatus
    from boosty_downloader.infrastructure.media_publication import PublishedFile
    from boosty_downloader.infrastructure.media_transfer import ReserveMediaPath


@dataclass(frozen=True, slots=True)
class MediaProgress:
    """One step of a media download, the same shape for aiohttp and yt-dlp."""

    # Bytes received since the start of this file.
    downloaded_bytes: int
    total_bytes: int | None
    # Bytes received since the previous report.
    delta_bytes: int


ProgressCallback = Callable[[MediaProgress], None]


class MediaDownloadError(Exception):
    """A media piece could not be saved. The transport error is the cause."""

    def __init__(
        self,
        message: str,
        resource_url: str,
        file: Path | None = None,
        *,
        failure: DownloadFailure = DownloadFailure.transient,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.resource_url = resource_url
        # Optional resource path for reporting; this error never owns cleanup.
        self.file = file
        self.failure = failure


_EXT_VIDEO_INFO_FAILED = (
    "External video unavailable or access restricted (can't get info)"
)
_EXT_VIDEO_DOWNLOAD_FAILED = 'External video download failed'
_EXT_VIDEO_UNAVAILABLE = 'External video unavailable'


class PostMediaDownloader:
    """Download post media into destinations reserved by its record owner."""

    def __init__(
        self,
        http: RetryClient,
        external_videos: ExternalVideosDownloader,
    ) -> None:
        self._http = http
        self._external_videos = external_videos

    async def download_image(
        self,
        image: PostDataChunkImage,
        on_progress: ProgressCallback,
        *,
        reserve: ReserveMediaPath,
    ) -> PublishedFile:
        """Save an image. The name is a bare uuid: Content-Type gives the extension."""
        return await self._download(
            media=image,
            filename=URL(image.url).name,
            reserve=reserve,
            guess_extension=True,
            on_progress=on_progress,
        )

    async def download_file(
        self,
        file: PostDataChunkFile,
        on_progress: ProgressCallback,
        *,
        reserve: ReserveMediaPath,
    ) -> PublishedFile:
        """Save an attachment under the author's filename, extension included."""
        return await self._download(
            media=file,
            filename=file.filename,
            reserve=reserve,
            guess_extension=False,
            on_progress=on_progress,
        )

    async def download_audio(
        self,
        audio: PostDataChunkAudio,
        on_progress: ProgressCallback,
        *,
        reserve: ReserveMediaPath,
    ) -> PublishedFile:
        """Save an audio track under its title, which already carries the extension."""
        return await self._download(
            media=audio,
            filename=audio.title,
            reserve=reserve,
            guess_extension=False,
            on_progress=on_progress,
        )

    async def download_boosty_video(
        self,
        video: PostDataChunkBoostyVideo,
        on_progress: ProgressCallback,
        *,
        reserve: ReserveMediaPath,
    ) -> PublishedFile:
        """Save a Boosty video as 'Title (id8)' plus the extension Content-Type gives."""
        return await self._download(
            media=video,
            filename=boosty_video_filename(video.title, video.id),
            reserve=reserve,
            guess_extension=True,
            on_progress=on_progress,
        )

    async def download_external_video(
        self,
        video: PostDataChunkExternalVideo,
        on_progress: ProgressCallback,
        *,
        reserve: ReserveMediaPath,
    ) -> PublishedFile:
        """Save a YouTube/Vimeo video through yt-dlp, off the event loop."""

        def relay(status: ExternalVideoDownloadStatus) -> None:
            on_progress(
                MediaProgress(
                    downloaded_bytes=status.downloaded_bytes or 0,
                    total_bytes=status.total_bytes,
                    delta_bytes=status.delta_bytes,
                )
            )

        try:
            return await self._external_videos.download_reserved_video(
                video.url, reserve, progress_hook=relay
            )
        except ExtVideoInterruptedByUserError as e:
            raise CancelledError from e
        except DownloadIOFailureError as e:
            raise MediaDownloadError(
                e.message, resource_url=video.url, failure=e.failure
            ) from e
        except ExtVideoUnavailableError as e:
            message = f'{_EXT_VIDEO_UNAVAILABLE}: {e.reason}'
            raise MediaDownloadError(
                message,
                resource_url=e.video_url or video.url,
                failure=DownloadFailure.unavailable,
            ) from e
        except ExtVideoInfoError as e:
            raise MediaDownloadError(
                _EXT_VIDEO_INFO_FAILED, resource_url=video.url
            ) from e
        # The base class catches every present and future family member:
        # a raw yt-dlp failure must never escape as a traceback.
        except ExtVideoError as e:
            raise MediaDownloadError(
                _EXT_VIDEO_DOWNLOAD_FAILED, resource_url=e.video_url or video.url
            ) from e

    async def _download(
        self,
        *,
        media: PostDataChunkFile
        | PostDataChunkImage
        | PostDataChunkAudio
        | PostDataChunkBoostyVideo,
        filename: str,
        reserve: ReserveMediaPath,
        guess_extension: bool,
        on_progress: ProgressCallback,
    ) -> PublishedFile:
        def relay(status: DownloadingStatus) -> None:
            on_progress(
                MediaProgress(
                    downloaded_bytes=status.total_downloaded_bytes,
                    total_bytes=status.total_bytes,
                    delta_bytes=status.downloaded_bytes,
                )
            )

        try:
            return await download_reserved_file(
                ReservedDownloadFileConfig(
                    session=self._http,
                    url=media.url,
                    filename=filename,
                    reserve=reserve,
                    on_status_update=relay,
                    guess_extension=guess_extension,
                    expected_size=media.size
                    if isinstance(media, PostDataChunkFile)
                    else None,
                )
            )
        except DownloadCancelledError as error:
            raise CancelledError from error
        except DownloadError as error:
            raise MediaDownloadError(
                error.message, resource_url=error.resource_url, failure=error.failure
            ) from error
