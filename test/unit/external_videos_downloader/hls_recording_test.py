"""The publisher needs fragment evidence for each selected HLS recording."""

from pathlib import Path

import pytest

from boosty_downloader.infrastructure.external_videos_downloader.prepared_video import (
    CaptureFinalFilePP,
    UnverifiedHlsError,
)

_VIDEO = {'protocol': 'm3u8', 'format_id': 'video'}
_AUDIO = {'protocol': 'm3u8_native', 'format_id': 'audio'}


def test_one_verified_track_cannot_cover_a_direct_ffmpeg_audio_download() -> None:
    capture = CaptureFinalFilePP()
    capture.observe_fragment(
        {
            'status': 'downloading',
            'info_dict': _VIDEO,
            'fragment_index': 6,
            'fragment_count': 6,
        }
    )
    capture.observe_fragment({'status': 'finished', 'info_dict': _AUDIO})
    with pytest.raises(UnverifiedHlsError):
        capture.run({'filepath': 'movie.mp4', 'requested_formats': [_VIDEO, _AUDIO]})
    assert capture.path is None


@pytest.mark.parametrize(('index', 'count'), [(0, 6), (1, 0), (5, 6)])
def test_incomplete_fragment_progress_cannot_publish_a_recording(
    index: int, count: int
) -> None:
    capture = CaptureFinalFilePP()
    capture.observe_fragment(
        {
            'status': 'downloading',
            'info_dict': _VIDEO,
            'fragment_index': index,
            'fragment_count': count,
        }
    )
    with pytest.raises(UnverifiedHlsError):
        capture.run({**_VIDEO, 'filepath': 'movie.mp4'})
    assert capture.path is None


def test_a_merge_accepts_an_initialization_fragment_and_a_selected_period() -> None:
    capture = CaptureFinalFilePP()
    period = {**_AUDIO, 'format_index': 0}
    for track, index in ((_VIDEO, 7), (period, 3)):
        capture.observe_fragment(
            {
                'status': 'downloading',
                'info_dict': track,
                'fragment_index': index,
                'fragment_count': 6,
            }
        )
    capture.run({'filepath': 'movie.mp4', 'requested_formats': [_VIDEO, period]})
    assert capture.path == Path('movie.mp4')


@pytest.mark.parametrize(
    'selection',
    [
        {'protocol': 'https', 'formats': [_VIDEO]},
        {'protocol': 'http_dash_segments'},
        {**_VIDEO, 'is_live': True},
    ],
)
def test_non_recordings_need_no_hls_evidence(selection: dict[str, object]) -> None:
    capture = CaptureFinalFilePP()
    capture.run({**selection, 'filepath': 'movie.mp4'})
    assert capture.path == Path('movie.mp4')
