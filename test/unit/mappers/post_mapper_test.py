from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING

from boosty_downloader.application.mappers.post_mapper import (
    PostMappingResult,
    map_post_dto_to_domain,
)
from boosty_downloader.domain.content_types import DownloadContentTypeFilter
from boosty_downloader.domain.post_data_chunks import PostDataChunkTextualList
from boosty_downloader.infrastructure.boosty_api.models.post.base_post_data import (
    BoostyPostDataImageDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post import PostDTO
from boosty_downloader.infrastructure.boosty_api.models.unknown_content import (
    UnknownContent,
    collect_unknown_content,
)

if TYPE_CHECKING:
    from boosty_downloader.infrastructure.boosty_api.models.post.base_post_data import (
        BasePostData,
    )
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_audio import (
    BoostyPostDataAudioDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_file import (
    BoostyPostDataFileDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_list import (
    BoostyPostDataListDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_ok_video import (
    BoostyOkVideoType,
    BoostyOkVideoUrl,
    BoostyPostDataOkVideoDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_text import (
    BoostyPostDataTextDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.post.post_data_types.post_data_unknown import (
    BoostyPostDataUnknownDTO,
)
from boosty_downloader.infrastructure.boosty_api.models.unknown_value import (
    BoostyUnknownValue,
)


def _make_post_dto(data: list[BasePostData]) -> PostDTO:
    return PostDTO(
        id='test-uuid-1234',
        title='Test Post',
        created_at=datetime(2024, 1, 1, tzinfo=timezone.utc),
        updated_at=datetime(2024, 1, 1, tzinfo=timezone.utc),
        has_access=True,
        signed_query='sig=abc',
        data=data,
    )


def _make_ok_video(
    *, complete: bool, upload_status: str | None = None
) -> BoostyPostDataOkVideoDTO:
    return BoostyPostDataOkVideoDTO(
        type='ok_video',
        id='vid-1',
        title='test video',
        failover_host='https://example.com',
        duration=timedelta(seconds=120),
        upload_status=upload_status,
        complete=complete,
        player_urls=[
            BoostyOkVideoUrl(
                type=BoostyOkVideoType.medium, url='https://example.com/video.mp4'
            ),
        ],
    )


def _make_audio(
    *, complete: bool, upload_status: str | None = None
) -> BoostyPostDataAudioDTO:
    return BoostyPostDataAudioDTO(
        type='audio_file',
        id='audio-1',
        url='https://example.com/audio.mp3',
        title='test audio',
        size=1024,
        complete=complete,
        time_code=0,
        show_views_counter=False,
        upload_status=upload_status,
        views_counter=0,
    )


def _make_file(payload: dict[str, object]) -> BoostyPostDataFileDTO:
    return BoostyPostDataFileDTO.model_validate(
        {
            'type': 'file',
            'id': 'f1',
            'url': 'https://cdn/f',
            'title': 'a.zip',
            **payload,
        }
    )


def test_complete_ok_video_is_mapped():
    post_dto = _make_post_dto([_make_ok_video(complete=True, upload_status='ok')])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert isinstance(result, PostMappingResult)
    assert len(result.post.post_data_chunks) == 1
    assert not result.incomplete_content_types


def test_incomplete_ok_video_is_skipped():
    post_dto = _make_post_dto([_make_ok_video(complete=False)])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 0
    assert DownloadContentTypeFilter.boosty_videos in result.incomplete_content_types


def test_incomplete_ok_video_with_null_upload_status():
    post_dto = _make_post_dto([_make_ok_video(complete=False, upload_status=None)])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 0
    assert DownloadContentTypeFilter.boosty_videos in result.incomplete_content_types


def test_complete_audio_is_mapped():
    post_dto = _make_post_dto([_make_audio(complete=True)])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 1
    assert not result.incomplete_content_types


def test_incomplete_audio_is_skipped():
    post_dto = _make_post_dto([_make_audio(complete=False)])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 0
    assert DownloadContentTypeFilter.audio in result.incomplete_content_types


def test_unfinished_file_upload_is_skipped_and_marked_for_the_next_run():
    """The url of such a file answers 404: 5 attempts and a failed post for nothing."""
    result = map_post_dto_to_domain(
        _make_post_dto([_make_file({'complete': False, 'size': 0})]),
        preferred_video_quality=BoostyOkVideoType.medium,
    )

    assert result.post.post_data_chunks == []
    assert result.incomplete_content_types == {DownloadContentTypeFilter.files}


def test_file_without_the_completeness_flag_is_treated_as_finished():
    """An answer that drops the flag must not hide every attachment."""
    result = map_post_dto_to_domain(
        _make_post_dto([_make_file({'size': 5})]),
        preferred_video_quality=BoostyOkVideoType.medium,
    )

    assert len(result.post.post_data_chunks) == 1
    assert result.incomplete_content_types == set()


def test_mixed_post_with_incomplete_video_and_complete_text():
    text_chunk = BoostyPostDataTextDTO(
        type='text',
        content='Hello world',
        modificator='',
    )
    post_dto = _make_post_dto(
        [
            text_chunk,
            _make_ok_video(complete=False),
            _make_audio(complete=True),
        ]
    )
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    # Text and audio should be mapped, incomplete video skipped
    assert len(result.post.post_data_chunks) == 2
    assert DownloadContentTypeFilter.boosty_videos in result.incomplete_content_types
    assert DownloadContentTypeFilter.audio not in result.incomplete_content_types


def test_unknown_chunk_is_skipped_and_counted():
    unknown = BoostyPostDataUnknownDTO(type='super_new_thing')
    post_dto = _make_post_dto([unknown])

    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert result.post.post_data_chunks == []
    assert collect_unknown_content(post_dto) == {
        UnknownContent(path='data[0].type', raw='super_new_thing')
    }


def test_unknown_video_url_type_is_reported_not_fatal():
    video = BoostyPostDataOkVideoDTO(
        type='ok_video',
        id='vid-1',
        title='test video',
        failover_host='https://example.com',
        duration=timedelta(seconds=120),
        upload_status='ok',
        complete=True,
        player_urls=[
            BoostyOkVideoUrl(
                type=BoostyUnknownValue(raw='imaginary_dash'), url='https://e/1'
            ),
            BoostyOkVideoUrl(type=BoostyOkVideoType.medium, url='https://e/2'),
        ],
    )

    post_dto = _make_post_dto([video])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 1
    assert collect_unknown_content(post_dto) == {
        UnknownContent(path='data[0].playerUrls[0].type', raw='imaginary_dash')
    }


def _video_with_urls(urls: list[BoostyOkVideoUrl]) -> BoostyPostDataOkVideoDTO:
    return BoostyPostDataOkVideoDTO(
        type='ok_video',
        id='vid-1',
        title='Стрим-запись',
        failover_host='https://example.com',
        duration=timedelta(seconds=120),
        upload_status='ok',
        complete=True,
        player_urls=urls,
    )


def test_stream_only_video_is_skipped_with_a_warning_and_a_retry():
    """A silent drop hides the video from the user forever."""
    video = _video_with_urls(
        [BoostyOkVideoUrl(type=BoostyOkVideoType.hls, url='https://e/v.m3u8')]
    )

    result = map_post_dto_to_domain(
        _make_post_dto([video]), preferred_video_quality=BoostyOkVideoType.medium
    )

    assert result.post.post_data_chunks == []
    assert result.stream_only_videos == ['Стрим-запись']
    assert DownloadContentTypeFilter.boosty_videos in result.incomplete_content_types


def test_video_with_all_empty_urls_stays_silently_dropped():
    """No content at all is not a stream: the warning must not lie."""
    video = _video_with_urls(
        [
            BoostyOkVideoUrl(type=BoostyOkVideoType.hls, url=''),
            BoostyOkVideoUrl(type=BoostyOkVideoType.medium, url=''),
        ]
    )

    result = map_post_dto_to_domain(
        _make_post_dto([video]), preferred_video_quality=BoostyOkVideoType.medium
    )

    assert result.post.post_data_chunks == []
    assert result.stream_only_videos == []
    assert result.incomplete_content_types == set()


def test_list_with_unknown_style_keeps_its_items():
    list_chunk = BoostyPostDataListDTO.model_validate(
        {
            'type': 'list',
            'style': 'checklist',
            'items': [{'data': [{'type': 'text', 'content': 'point one'}]}],
        }
    )

    post_dto = _make_post_dto([list_chunk])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 1
    assert collect_unknown_content(post_dto) == {
        UnknownContent(path='data[0].style', raw='checklist')
    }


def test_link_in_list_is_mapped_and_only_unknown_elements_are_reported():
    url = 'https://example.com/lesson'
    parts = [
        {'type': 'link', 'content': 'lesson', 'url': url, 'explicit': False},
        {'type': 'custom', 'content': 'other'},
    ]
    chunk = BoostyPostDataListDTO.model_validate(
        {'type': 'list', 'items': [{'data': parts}]}
    )
    post_dto = _make_post_dto([chunk])

    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    (mapped,) = result.post.post_data_chunks
    assert isinstance(mapped, PostDataChunkTextualList)
    (text_chunk,) = mapped.items[0].data
    (fragment,) = text_chunk.text_fragments
    assert (fragment.text, fragment.link_url) == ('lesson', url)
    assert collect_unknown_content(post_dto) == {
        UnknownContent(path='data[0].items[0].data[1].type', raw='custom')
    }


def test_incomplete_link_inside_list_is_reported_without_losing_the_post():
    parts = [
        {'type': 'link', 'content': '2026', 'explicit': True},
        {'type': 'text', 'content': 'still here'},
    ]
    chunk = BoostyPostDataListDTO.model_validate(
        {'type': 'list', 'items': [{'data': parts}]}
    )
    post_dto = _make_post_dto([chunk])

    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    (mapped,) = result.post.post_data_chunks
    assert isinstance(mapped, PostDataChunkTextualList)
    assert [
        (fragment.text, fragment.link_url)
        for item in mapped.items[0].data
        for fragment in item.text_fragments
    ] == [('2026', None), ('still here', None)]
    assert collect_unknown_content(post_dto) == {
        UnknownContent(path='data[0].items[0].data[0].type', raw='link')
    }


def test_non_text_list_item_is_reported_not_silent():
    list_chunk = BoostyPostDataListDTO.model_validate(
        {
            'type': 'list',
            'style': 'unordered',
            'items': [
                {'data': [{'type': 'text', 'content': 'point one'}]},
                {
                    'items': [{'data': [{'type': 'image', 'content': ''}]}],
                    'data': [{'type': 'text', 'content': 'point two'}],
                },
            ],
        }
    )

    post_dto = _make_post_dto([list_chunk])
    result = map_post_dto_to_domain(
        post_dto, preferred_video_quality=BoostyOkVideoType.medium
    )

    assert len(result.post.post_data_chunks) == 1
    assert collect_unknown_content(post_dto) == {
        UnknownContent(path='data[0].items[1].items[0].data[0].type', raw='image')
    }


def test_image_and_audio_urls_carry_the_signed_query():
    """Only files got the access signature: protected images and audio hit 403."""
    image = BoostyPostDataImageDTO.model_validate(
        {
            'type': 'image',
            'id': 'im-1',
            'url': 'https://cdn/img',
            'width': 1,
            'height': 1,
            'size': 1,
        }
    )

    result = map_post_dto_to_domain(
        _make_post_dto([image, _make_audio(complete=True)]),
        preferred_video_quality=BoostyOkVideoType.medium,
    )

    urls = [chunk.url for chunk in result.post.post_data_chunks]
    assert urls, 'both chunks must map'
    assert all(url.endswith('sig=abc') for url in urls), urls
