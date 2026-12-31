"""Typed prepared metadata and the completed yt-dlp output capture."""

from __future__ import annotations

from codecs import BOM_UTF8
from copy import deepcopy
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, TypeAlias, cast

from yt_dlp.postprocessor.common import PostProcessor
from yt_dlp.utils import DownloadError, PostProcessingError

YtVideoInfo: TypeAlias = dict[str, Any]
PostProcessorResult: TypeAlias = tuple[list[str], Any]

if TYPE_CHECKING:
    from yt_dlp.YoutubeDL import YoutubeDL

_HLS_PROTOCOLS = frozenset({'m3u8', 'm3u8_native'})


class UnverifiedHlsError(Exception):
    """The selected recording did not yield verifiable media segments."""


def _reject_playlist(path: Path) -> None:
    # A master playlist can yield a child playlist in place of media bytes.
    try:
        with path.open('rb') as track:
            header = track.read(512)
    except OSError as error:
        message = 'Cannot read the downloaded HLS track'
        raise DownloadError(message) from error
    if header.removeprefix(BOM_UTF8).lstrip().startswith(b'#EXTM3U'):
        message = 'Expected HLS media but received another playlist'
        raise UnverifiedHlsError(message)


@dataclass(frozen=True, slots=True)
class PreparedExternalVideo:
    """A concrete filename plus metadata kept inside the yt-dlp adapter."""

    url: str
    title: str
    filename: str
    _info: YtVideoInfo = field(repr=False)

    def process(self, downloader: YoutubeDL) -> None:
        """Consume a private metadata copy without extracting the URL again."""
        cast('Any', downloader).process_ie_result(deepcopy(self._info), download=True)


class CaptureFinalFilePP(PostProcessor):
    """Accept the final file only after checking each selected HLS recording."""

    def __init__(self) -> None:
        super().__init__()
        self.path: Path | None = None
        self._native_hls_tracks: set[str] = set()

    def observe_fragment(self, progress: YtVideoInfo) -> None:
        """Track which recordings used the strict native fragment downloader."""
        track = progress.get('info_dict')
        if (
            not track
            or track.get('is_live')
            or track.get('protocol') not in _HLS_PROTOCOLS
        ):
            return
        if progress.get('status') == 'finished' and progress.get('filename'):
            _reject_playlist(Path(progress['filename']))
        if progress.get('status') != 'downloading':
            return
        index = progress.get('fragment_index') or 0
        count = progress.get('fragment_count') or 0
        # A selected period covers only part of the playlist. An initialization
        # segment can also advance the index beyond the media count.
        if index < count and track.get('format_index') is None:
            return
        track_id = track.get('format_id')
        if index > 0 and count > 0 and isinstance(track_id, str) and track_id:
            self._native_hls_tracks.add(track_id)

    def _check_hls_tracks(self, information: YtVideoInfo) -> None:
        if information.get('is_live'):
            return
        for track in information.get('requested_formats') or [information]:
            if (
                track.get('protocol') in _HLS_PROTOCOLS
                and track.get('format_id') not in self._native_hls_tracks
            ):
                # Direct FFmpeg reads can succeed after silently skipping segments.
                message = 'Cannot verify the HLS fragments of this recording'
                raise UnverifiedHlsError(message)

    def run(self, information: Any) -> PostProcessorResult:  # noqa: ANN401 - yt-dlp owns the evolving info dictionary
        path = information.get('filepath')
        if self.path is not None or not isinstance(path, str) or not path:
            message = 'Expected one completed external video file'
            raise PostProcessingError(message)
        self._check_hls_tracks(information)
        self.path = Path(path)
        return [], information
