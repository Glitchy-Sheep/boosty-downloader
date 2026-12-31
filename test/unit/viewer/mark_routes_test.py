"""HTTP marks persist through the library ports and preserve guarded write semantics."""

from __future__ import annotations

import asyncio
import json
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import TYPE_CHECKING

import pytest
from aiohttp.test_utils import TestClient, TestServer
from support.viewer_read_library import (
    AUDIO_ID,
    LOCKED_ID,
    NOW,
    OLD_ID,
    POST_ID,
    TEXT_ID,
    ReadLibrary,
    make_library,
)

from boosty_downloader.application.post_body_renderer import StoredPostBodyRenderer
from boosty_downloader.domain.library_errors import LibraryWriteError
from boosty_downloader.domain.library_mutations import BulkMarkProgress
from boosty_downloader.domain.stored_post import LockedPost
from boosty_downloader.viewer import api_models as api
from boosty_downloader.viewer.app import create_app
from boosty_downloader.viewer.media_identity import media_identity

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Callable
    from concurrent.futures import Executor
    from pathlib import Path

    from aiohttp import ClientResponse, web

    from boosty_downloader.domain.library import PostFilters

_POST_MARK = f'/api/authors/writer/posts/{POST_ID}/marks'
_BULK_MARK = '/api/authors/writer/marks'
_SELECTION = f'{_BULK_MARK}/selection'
_UNDO = f'{_BULK_MARK}/undo'
_PROGRESS = f'{_BULK_MARK}/progress'
_NO_ENCODING = {'Accept-Encoding': 'br, identity;q=0'}
_POSITION = f'/api/authors/writer/media/{media_identity(POST_ID, AUDIO_ID)}/position'


@dataclass(frozen=True, slots=True)
class _HTTPFixture:
    library: ReadLibrary
    client: TestClient[web.Request, web.Application]


@pytest.fixture
async def http(tmp_path: Path) -> AsyncIterator[_HTTPFixture]:
    library = make_library(tmp_path / 'library')
    app = create_app(
        reader=library.reader,
        library_root=library.root,
        body_renderer=StoredPostBodyRenderer(),
    )
    async with TestClient(TestServer(app, handler_cancellation=True)) as client:
        yield _HTTPFixture(library, client)


async def _error(response: ClientResponse, status: int, code: str) -> None:
    assert response.status == status, await response.text()
    body = api.ErrorResponse.model_validate(await response.json())
    assert body.error.code == code
    assert response.headers['X-Content-Type-Options'] == 'nosniff'
    assert 'frame-ancestors' in response.headers['Content-Security-Policy']


async def _detail(http: _HTTPFixture) -> api.PostDetail:
    response = await http.client.get(f'/api/authors/writer/posts/{POST_ID}')
    assert response.status == 200
    return api.PostDetail.model_validate(await response.json())


async def test_single_marks_update_fresh_post_author_and_keep_other_fields(
    http: _HTTPFixture,
) -> None:
    before = await _detail(http)
    assert before.updated
    assert before.favorite
    response = await http.client.put(_POST_MARK, json={'seen': True})
    assert response.status == 200
    marked = api.MarkResult.model_validate(await response.json())
    assert marked.post.seen
    assert not marked.post.updated
    assert marked.post.favorite
    assert marked.author.unseen == 1
    assert (await _detail(http)).media == before.media
    response = await http.client.put(_POST_MARK, json={'favorite': False})
    favorite = api.MarkResult.model_validate(await response.json())
    assert favorite.post.seen
    assert not favorite.post.favorite
    assert favorite.author.favorites == 0
    response = await http.client.put(_POST_MARK, json={'seen': False})
    unseen = api.MarkResult.model_validate(await response.json())
    assert not unseen.post.seen
    assert unseen.author.unseen == 2
    marks = http.library.reader.get_marks('writer', POST_ID)
    assert marks is not None
    assert marks.seen_at is None
    assert not marks.favorite
    assert marks.positions[AUDIO_ID].seconds == 34


async def test_bulk_uses_complete_filtered_snapshot_counts_changes_and_skips_locked(
    http: _HTTPFixture,
) -> None:
    response = await http.client.post(
        _BULK_MARK, json={'seen': True, 'filters': {'unseen': True}}
    )
    assert response.status == 200
    assert await response.json() == {'count': 2}
    response = await http.client.get('/api/authors/writer/posts?unseen=1')
    assert (await response.json())['total'] == 0
    response = await http.client.post(_BULK_MARK, json={'seen': True, 'filters': {}})
    assert await response.json() == {'count': 0}
    response = await http.client.post(
        _BULK_MARK, json={'seen': False, 'filters': {'tag': 'text'}}
    )
    assert await response.json() == {'count': 1}
    response = await http.client.post(
        _BULK_MARK, json={'seen': True, 'filters': {'locked': True}}
    )
    assert await response.json() == {'count': 0}
    response = await http.client.get(_PROGRESS)
    assert response.headers['Cache-Control'] == 'no-store'
    assert api.BulkMarksProgressResponse.model_validate(
        await response.json()
    ) == api.BulkMarksProgressResponse(active=False)


async def test_confirmed_bulk_ignores_new_matches_on_save_and_retry(
    http: _HTTPFixture,
) -> None:
    await http.client.put(_POST_MARK, json={'seen': True})
    filters = {'unseen': True}
    path = '/api/authors/writer/posts?unseen=1'
    before = await (await http.client.get(path)).json()
    assert [row['id'] for row in before['rows']] == [TEXT_ID]
    request = {'seen': True, 'filters': filters, 'post_ids': [TEXT_ID]}

    await http.client.put(_POST_MARK, json={'seen': False})
    response = await http.client.post(_BULK_MARK, json=request)
    assert response.status == 200
    assert await response.json() == {'count': 1}
    after = await (await http.client.get(path)).json()
    assert [row['id'] for row in after['rows']] == [POST_ID]
    retry = await http.client.post(_BULK_MARK, json=request)
    assert await retry.json() == {'count': 0}
    assert not (await _detail(http)).seen


async def test_confirmed_bulk_requires_both_eligible_ids_and_matching_filters(
    http: _HTTPFixture,
) -> None:
    response = await http.client.post(
        _BULK_MARK,
        json={
            'seen': True,
            'filters': {'tag': 'text'},
            'post_ids': [POST_ID, TEXT_ID[:8], LOCKED_ID],
        },
    )
    assert response.status == 200
    assert await response.json() == {'count': 0}
    assert (await _detail(http)).updated
    remaining = await http.client.get('/api/authors/writer/posts?unseen=1')
    assert (await remaining.json())['total'] == 2


async def test_confirmed_bulk_accepts_large_timelines_and_full_ids(
    http: _HTTPFixture,
) -> None:
    ids = [f'{n:08d}-1111-4111-8111-111111111111' for n in range(30_000)]
    response = await http.client.post(
        _BULK_MARK, json={'seen': True, 'filters': {}, 'post_ids': [*ids, TEXT_ID]}
    )
    assert response.status == 200
    assert await response.json() == {'count': 1}
    assert (await _detail(http)).updated


async def test_selection_accepts_the_same_large_timeline_and_can_undo(
    http: _HTTPFixture,
) -> None:
    ids = [f'{n:08d}-1111-4111-8111-111111111111' for n in range(30_000)]
    response = await http.client.post(
        _SELECTION, json={'seen': True, 'post_ids': [*ids, POST_ID]}
    )
    assert response.status == 200
    receipt = api.SelectionResult.model_validate(await response.json())
    assert receipt.count == 1
    assert receipt.undo
    undo = await http.client.post(_UNDO, json={'undo': receipt.undo})
    assert await undo.json() == {'count': 1}
    assert (await _detail(http)).updated


@pytest.mark.parametrize('route', [_SELECTION, _BULK_MARK])
async def test_large_mark_requests_are_still_bounded(
    http: _HTTPFixture, route: str
) -> None:
    fields: dict[str, object] = {'post_ids': [POST_ID], 'seen': True}
    if route == _BULK_MARK:
        fields['filters'] = {}
    body = json.dumps(fields).encode().ljust(4 * 1024 * 1024)
    headers = {'Content-Type': 'application/json'}
    response = await http.client.post(route, data=body + b' ', headers=headers)
    assert response.status == 413
    assert (await _detail(http)).updated
    response = await http.client.post(route, data=body, headers=headers)
    assert response.status == 200
    assert not (await _detail(http)).updated


async def test_bulk_honors_the_same_union_of_types_and_exact_tags_as_the_list(
    http: _HTTPFixture,
) -> None:
    response = await http.client.post(
        _BULK_MARK,
        json={
            'seen': True,
            'filters': {'kind': ['images', 'videos'], 'tag': ['lesson', 'text']},
        },
    )
    assert response.status == 200
    assert await response.json() == {'count': 1}
    remaining = await http.client.get('/api/authors/writer/posts?unseen=1')
    assert [row['id'] for row in (await remaining.json())['rows']] == [TEXT_ID]


@pytest.mark.parametrize(
    ('method', 'route', 'body'),
    [
        ('PUT', _POST_MARK, {'favorite': False}),
        ('PUT', _POSITION, {'seconds': 25, 'duration': 90}),
        ('POST', _BULK_MARK, {'seen': True, 'filters': {}}),
    ],
)
async def test_unacceptable_encoding_rejects_writes_before_mutation(
    http: _HTTPFixture, method: str, route: str, body: dict[str, object]
) -> None:
    before = http.library.reader.get_marks('writer', POST_ID)
    response = await http.client.request(method, route, json=body, headers=_NO_ENCODING)
    assert response.status == 406
    assert http.library.reader.get_marks('writer', POST_ID) == before


async def test_unacceptable_encoding_preserves_selection_and_undo(
    http: _HTTPFixture,
) -> None:
    selection = {'post_ids': [POST_ID], 'seen': True}
    rejected = await http.client.post(_SELECTION, json=selection, headers=_NO_ENCODING)
    assert rejected.status == 406
    assert (await _detail(http)).updated

    response = await http.client.post(_SELECTION, json=selection)
    receipt = api.SelectionResult.model_validate(await response.json())
    assert receipt.count == 1
    assert receipt.undo
    undo = {'undo': receipt.undo}
    rejected = await http.client.post(_UNDO, json=undo, headers=_NO_ENCODING)
    assert rejected.status == 406
    assert not (await _detail(http)).updated
    response = await http.client.post(_UNDO, json=undo)
    assert await response.json() == {'count': 1}
    assert (await _detail(http)).updated


async def test_selection_and_undo_return_exact_counts_and_restore_updated(
    http: _HTTPFixture,
) -> None:
    before = await _detail(http)
    assert before.updated
    selection = {'post_ids': [POST_ID, OLD_ID, LOCKED_ID, TEXT_ID[:8]], 'seen': True}
    response = await http.client.post(_SELECTION, json=selection)
    assert response.status == 200
    assert response.headers['Cache-Control'] == 'no-store'
    receipt = api.SelectionResult.model_validate(await response.json())
    assert receipt.count == 1
    assert receipt.undo
    assert POST_ID not in receipt.undo
    assert not (await _detail(http)).updated
    remaining = await http.client.get('/api/authors/writer/posts?unseen=1')
    assert [row['id'] for row in (await remaining.json())['rows']] == [TEXT_ID]
    noop = await http.client.post(_SELECTION, json=selection)
    assert await noop.json() == {'count': 0, 'undo': None}
    undo = {'undo': receipt.undo}
    await _error(
        await http.client.post('/api/authors/empty/marks/undo', json=undo),
        409,
        'mark_conflict',
    )
    response = await http.client.post(_UNDO, json=undo)
    assert response.status == 200
    assert await response.json() == {'count': 1}
    assert await _detail(http) == before
    await _error(await http.client.post(_UNDO, json=undo), 409, 'mark_conflict')


@pytest.mark.parametrize(
    ('route', 'body'),
    [
        (_BULK_MARK, {'filters': {}, 'post_ids': [], 'seen': True}),
        (_BULK_MARK, {'filters': {}, 'post_ids': None, 'seen': True}),
        (_BULK_MARK, {'filters': {}, 'post_ids': [''], 'seen': True}),
        (_BULK_MARK, {'filters': {}, 'post_ids': [POST_ID, POST_ID], 'seen': True}),
        (_SELECTION, {'post_ids': [], 'seen': True}),
        (_SELECTION, {'post_ids': [POST_ID, POST_ID], 'seen': True}),
        (_SELECTION, {'post_ids': [POST_ID], 'seen': 1}),
        (_SELECTION, {'post_ids': [POST_ID], 'seen': True, 'filters': {}}),
        (f'{_SELECTION}?fav=1', {'post_ids': [POST_ID], 'seen': True}),
        (_UNDO, {'undo': ''}),
        (_UNDO, {'undo': 'invalid', 'post_ids': [POST_ID]}),
        (_UNDO, {'undo': 'invalid', 'seen_at': NOW.isoformat()}),
        (f'{_UNDO}?seen=1', {'undo': 'invalid'}),
    ],
)
async def test_bad_selections_and_undo_cannot_change_marks(
    http: _HTTPFixture, route: str, body: dict[str, object]
) -> None:
    before = await _detail(http)
    await _error(await http.client.post(route, json=body), 400, 'invalid_request')
    assert await _detail(http) == before


@pytest.mark.parametrize(
    ('route', 'body'),
    [
        (_SELECTION, {'post_ids': [POST_ID], 'seen': True}),
        (_UNDO, {'undo': 'invalid'}),
    ],
)
async def test_selection_and_undo_share_write_guard_and_unknown_author_checks(
    http: _HTTPFixture, route: str, body: dict[str, object]
) -> None:
    before = await _detail(http)
    await _error(
        await http.client.post(
            route, json=body, headers={'Origin': 'https://foreign.test'}
        ),
        403,
        'write_not_allowed',
    )
    await _error(
        await http.client.post(route.replace('writer', 'missing'), json=body),
        404,
        'not_found',
    )
    assert await _detail(http) == before


@pytest.mark.parametrize(
    ('seconds', 'duration', 'finished', 'position'),
    [
        (12.5, 90, False, 12.5),
        (22.79, 24, False, 22.79),
        (22.8, 24, True, 0),
        (3590, 3600, True, 0),
        (3601, 3600, True, 0),
        (120, 0, False, 120),
    ],
)
async def test_position_response_matches_detail_and_completion_boundary(
    http: _HTTPFixture,
    seconds: float,
    duration: float,
    *,
    finished: bool,
    position: float,
) -> None:
    response = await http.client.put(
        _POSITION, json={'seconds': seconds, 'duration': duration}
    )
    assert response.status == 200, await response.text()
    item = api.MediaItem.model_validate(await response.json())
    assert item.finished is finished
    assert item.position_s == position
    detail = await _detail(http)
    assert next(media for media in detail.media if media.id == item.id) == item
    assert item.duration_s == 90
    assert detail.favorite
    assert detail.seen


async def test_removed_local_video_and_locked_retained_audio_keep_playback(
    http: _HTTPFixture,
) -> None:
    key = 'external_video:https://example.test/watch?a=b:c'
    route = f'/api/authors/writer/media/{media_identity(POST_ID, key)}/position'
    response = await http.client.put(route, json={'seconds': 5, 'duration': 100})
    assert response.status == 200
    removed = api.MediaItem.model_validate(await response.json())
    assert removed.removed
    assert removed.position_s == 5
    http.library.store.save_locked_post(LockedPost(http.library.record.post, NOW))
    response = await http.client.put(_POSITION, json={'seconds': 8, 'duration': 90})
    assert response.status == 200
    assert (await response.json())['position_s'] == 8
    await _error(
        await http.client.put(_POST_MARK, json={'favorite': False}),
        409,
        'mark_conflict',
    )
    await _error(
        await http.client.put(_POST_MARK, json={'seen': True}), 409, 'mark_conflict'
    )
    assert (await _detail(http)).favorite


@pytest.mark.parametrize(
    'route',
    [
        f'/api/authors/missing/posts/{POST_ID}/marks',
        '/api/authors/writer/posts/unknown/marks',
    ],
)
async def test_unknown_post_marks_return_404(http: _HTTPFixture, route: str) -> None:
    await _error(await http.client.put(route, json={'seen': True}), 404, 'not_found')


async def test_locked_only_and_unknown_bulk_or_media_have_distinct_errors(
    http: _HTTPFixture,
) -> None:
    await _error(
        await http.client.put(
            f'/api/authors/writer/posts/{LOCKED_ID}/marks', json={'seen': True}
        ),
        409,
        'mark_conflict',
    )
    await _error(
        await http.client.post(
            '/api/authors/missing/marks', json={'seen': True, 'filters': {}}
        ),
        404,
        'not_found',
    )
    await _error(
        await http.client.get('/api/authors/missing/marks/progress'), 404, 'not_found'
    )
    await _error(
        await http.client.put(
            '/api/authors/writer/media/invalid/position',
            json={'seconds': 1, 'duration': 90},
        ),
        400,
        'invalid_request',
    )
    unknown = media_identity(POST_ID, 'audio:unknown')
    await _error(
        await http.client.put(
            f'/api/authors/writer/media/{unknown}/position',
            json={'seconds': 1, 'duration': 90},
        ),
        404,
        'not_found',
    )
    image = media_identity(POST_ID, 'image:cover')
    await _error(
        await http.client.put(
            f'/api/authors/writer/media/{image}/position',
            json={'seconds': 1, 'duration': 90},
        ),
        409,
        'mark_conflict',
    )


@pytest.mark.parametrize(
    'body',
    [
        b'\xff',
        b'{',
        b'null',
        b'[]',
        b'{}',
        b'{"seen":1}',
        b'{"seen":"true"}',
        b'{"seen":null}',
        b'{"seen":true,"favorite":true}',
        b'{"seen":true,"extra":1}',
    ],
)
async def test_bad_mark_bodies_are_private_400_without_writes(
    http: _HTTPFixture, body: bytes
) -> None:
    before = http.library.reader.get_marks('writer', POST_ID)
    await _error(
        await http.client.put(
            _POST_MARK, data=body, headers={'Content-Type': 'application/json'}
        ),
        400,
        'invalid_request',
    )
    assert http.library.reader.get_marks('writer', POST_ID) == before


@pytest.mark.parametrize(
    'value', ['true', 'false', '-1', 'NaN', 'Infinity', '-Infinity', '"1"', 'null']
)
@pytest.mark.parametrize('field_name', ['seconds', 'duration'])
async def test_position_rejects_bad_numeric_values(
    http: _HTTPFixture, value: str, field_name: str
) -> None:
    fields = {'seconds': '1', 'duration': '90'}
    fields[field_name] = value
    body = '{"seconds":' + fields['seconds'] + ',"duration":' + fields['duration'] + '}'
    await _error(
        await http.client.put(
            _POSITION, data=body.encode(), headers={'Content-Type': 'application/json'}
        ),
        400,
        'invalid_request',
    )


@pytest.mark.parametrize(
    'filters',
    [
        {'tag': ''},
        {'kind': 'video'},
        {'unseen': 1},
        {'q': None},
        {'order': 'bad'},
        {'unknown': True},
    ],
)
async def test_bulk_rejects_filters_that_get_would_not_accept(
    http: _HTTPFixture, filters: dict[str, object]
) -> None:
    await _error(
        await http.client.post(_BULK_MARK, json={'seen': True, 'filters': filters}),
        400,
        'invalid_request',
    )


async def test_write_routes_and_progress_reject_unused_query_or_body(
    http: _HTTPFixture,
) -> None:
    await _error(
        await http.client.put(f'{_POST_MARK}?seen=0', json={'seen': True}),
        400,
        'invalid_request',
    )
    await _error(
        await http.client.post(
            f'{_BULK_MARK}?tag=x', json={'seen': True, 'filters': {}}
        ),
        400,
        'invalid_request',
    )
    await _error(
        await http.client.put(
            f'{_POSITION}?seconds=2', json={'seconds': 1, 'duration': 90}
        ),
        400,
        'invalid_request',
    )
    await _error(await http.client.get(f'{_PROGRESS}?extra=1'), 400, 'invalid_request')
    await _error(await http.client.get(_PROGRESS, data='{}'), 400, 'invalid_request')


@pytest.mark.parametrize(
    'headers',
    [
        {'Content-Type': 'text/plain'},
        {'Content-Type': 'application/json', 'Origin': 'null'},
        {'Content-Type': 'application/json', 'Origin': 'https://foreign.test'},
        {'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site'},
    ],
)
async def test_existing_write_guards_still_refuse_before_mutation(
    http: _HTTPFixture, headers: dict[str, str]
) -> None:
    before = http.library.reader.get_marks('writer', POST_ID)
    await _error(
        await http.client.put(_POST_MARK, data=b'{"seen":true}', headers=headers),
        403,
        'write_not_allowed',
    )
    assert http.library.reader.get_marks('writer', POST_ID) == before


async def test_same_origin_write_passes_and_foreign_host_retains_421(
    http: _HTTPFixture,
) -> None:
    origin = str(http.client.make_url('/')).rstrip('/')
    response = await http.client.put(
        _POST_MARK,
        json={'seen': True},
        headers={'Origin': origin, 'Sec-Fetch-Site': 'same-origin'},
    )
    assert response.status == 200
    await _error(
        await http.client.put(
            _POST_MARK, json={'seen': False}, headers={'Host': 'foreign.test'}
        ),
        421,
        'host_not_allowed',
    )


async def test_expected_storage_failure_is_409_without_private_path(
    http: _HTTPFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_args: object, **_kwargs: object) -> None:
        message = f'{http.library.root}/private/viewer.json failed'
        raise LibraryWriteError(message)

    monkeypatch.setattr(http.library.reader, 'set_seen', fail)
    response = await http.client.put(_POST_MARK, json={'seen': True})
    await _error(response, 409, 'library_unavailable')
    assert str(http.library.root) not in await response.text()


async def test_parallel_fields_survive_concurrent_http_writes(
    http: _HTTPFixture,
) -> None:
    responses = await asyncio.gather(
        http.client.put(_POST_MARK, json={'seen': False}),
        http.client.put(_POST_MARK, json={'favorite': False}),
        http.client.put(_POSITION, json={'seconds': 19, 'duration': 90}),
    )
    assert [response.status for response in responses] == [200, 200, 200]
    detail = await _detail(http)
    assert not detail.seen
    assert not detail.favorite
    assert (
        next(
            item
            for item in detail.media
            if item.id == media_identity(POST_ID, AUDIO_ID)
        ).position_s
        == 19
    )


@pytest.mark.parametrize('action', ['progress', 'bulk'])
async def test_active_bulk_does_not_queue_progress_or_busy_behind_its_worker(
    http: _HTTPFixture, monkeypatch: pytest.MonkeyPatch, action: str
) -> None:
    loop = asyncio.get_running_loop()
    original = loop.run_in_executor
    entered, release = asyncio.Event(), threading.Event()

    def held(
        _author: str,
        _filters: PostFilters,
        *,
        seen: bool,
        post_ids: frozenset[str] | None,
        progress: Callable[[BulkMarkProgress], None],
    ) -> int:
        assert seen
        assert post_ids is None
        progress(BulkMarkProgress(2, 1, 1))
        loop.call_soon_threadsafe(entered.set)
        assert release.wait(5)
        return 2

    def schedule(
        _executor: Executor | None, fn: Callable[..., object], *args: object
    ) -> asyncio.Future[object]:
        return original(pool, fn, *args)

    with ThreadPoolExecutor(max_workers=1) as pool, monkeypatch.context() as patch:
        patch.setattr(loop, 'run_in_executor', schedule)
        patch.setattr(http.library.reader, 'set_seen_many', held)
        body: dict[str, object] = {'seen': True, 'filters': {}}
        caller = asyncio.create_task(http.client.post(_BULK_MARK, json=body))
        try:
            await asyncio.wait_for(entered.wait(), 3)
            if action == 'progress':
                response = await asyncio.wait_for(http.client.get(_PROGRESS), 1)
                state = api.BulkMarksProgressResponse.model_validate(
                    await response.json()
                )
                assert state == api.BulkMarksProgressResponse(
                    active=True, total=2, completed=1, changed=1
                )
            else:
                response = await asyncio.wait_for(
                    http.client.post(_BULK_MARK, json=body), 1
                )
                await _error(response, 409, 'marks_busy')
        finally:
            release.set()
            assert (await caller).status == 200


async def test_progress_is_visible_during_real_writes_and_disconnect_keeps_busy(
    http: _HTTPFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    entered, release = threading.Event(), threading.Event()
    original = http.library.reader.set_seen_many

    def held(
        author: str,
        filters: PostFilters,
        *,
        seen: bool,
        post_ids: frozenset[str] | None,
        progress: Callable[[BulkMarkProgress], None] | None = None,
    ) -> int | None:
        def report(value: BulkMarkProgress) -> None:
            if progress is not None:
                progress(value)
            if value.completed == 1:
                entered.set()
                assert release.wait(5)

        return original(author, filters, seen=seen, post_ids=post_ids, progress=report)

    monkeypatch.setattr(http.library.reader, 'set_seen_many', held)
    caller = asyncio.create_task(
        http.client.post(_BULK_MARK, json={'seen': True, 'filters': {'unseen': True}})
    )
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        response = await asyncio.wait_for(http.client.get(_PROGRESS), 1)
        state = api.BulkMarksProgressResponse.model_validate(await response.json())
        assert state.active
        assert state.total == 2
        assert state.completed == state.changed == 1
        caller.cancel()
        with pytest.raises(asyncio.CancelledError):
            await caller
        await _error(
            await http.client.post(_BULK_MARK, json={'seen': False, 'filters': {}}),
            409,
            'marks_busy',
        )
        await _error(
            await http.client.post(
                _SELECTION, json={'seen': False, 'post_ids': [POST_ID]}
            ),
            409,
            'marks_busy',
        )
        await _error(
            await http.client.post(_UNDO, json={'undo': 'invalid'}),
            409,
            'marks_busy',
        )
        assert (await http.client.get('/api/authors/empty/posts')).status == 200
        release.set()
        for _ in range(100):
            response = await http.client.get(_PROGRESS)
            if not (await response.json())['active']:
                break
            await asyncio.sleep(0.01)
        else:
            pytest.fail('Bulk worker did not finish')
        response = await http.client.get('/api/authors/writer/posts?unseen=1')
        assert (await response.json())['total'] == 0
    finally:
        release.set()
