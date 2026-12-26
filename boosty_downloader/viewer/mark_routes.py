"""User mark and playback mutations through the injected library reader."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final, TypeVar

from aiohttp import web
from pydantic import TypeAdapter

from boosty_downloader.viewer import api_models as api
from boosty_downloader.viewer.compression import json_encoding
from boosty_downloader.viewer.mapping import author_response, post_response
from boosty_downloader.viewer.mark_progress import BulkMarksCoordinator, MarksBusyError
from boosty_downloader.viewer.media_identity import decode_media_identity
from boosty_downloader.viewer.media_mapping import media_item_response
from boosty_downloader.viewer.media_paths import is_author_component
from boosty_downloader.viewer.query import library_post_filters
from boosty_downloader.viewer.requests import read_body, require_empty_request
from boosty_downloader.viewer.responses import model_response

if TYPE_CHECKING:
    from boosty_downloader.application.ports import LibraryReader
    from boosty_downloader.domain.library_media import MediaIdentity
    from boosty_downloader.viewer.mark_progress import BulkOperation

_Result = TypeVar('_Result')
_MARK_REQUEST = TypeAdapter(api.MarkRequest)
# A confirmed list of 100,000 UUIDs fits in 4 MiB.
_BULK_BODY_LIMIT: Final = 4 * 1024 * 1024
_BULK_REQUEST = TypeAdapter(api.ConfirmedBulkMarksRequest | api.BulkMarksRequest)
_SELECTION_REQUEST = TypeAdapter(api.SelectionRequest)
_UNDO_REQUEST = TypeAdapter(api.UndoRequest)
_POSITION_REQUEST = TypeAdapter(api.PositionRequest)


async def _read_update(
    request: web.Request, adapter: TypeAdapter[_Result], *, bulk: bool = False
) -> _Result:
    """Only apply changes when the client can receive the JSON receipt."""
    json_encoding(request)
    if bulk:
        request = request.clone(client_max_size=_BULK_BODY_LIMIT)
    return await read_body(request, adapter)


def _author_name(request: web.Request) -> str:
    author = request.match_info['author']
    if not is_author_component(author):
        raise web.HTTPNotFound
    return author


@dataclass(slots=True)
class MarkRoutes:
    """Map mutation results without rendering a post body or reading it again."""

    reader: LibraryReader
    coordinator: BulkMarksCoordinator = field(default_factory=BulkMarksCoordinator)

    def register(self, app: web.Application) -> None:
        app.router.add_put('/api/authors/{author}/posts/{post_id}/marks', self.mark)
        app.router.add_post('/api/authors/{author}/marks', self.bulk)
        app.router.add_post('/api/authors/{author}/marks/selection', self.selection)
        app.router.add_post('/api/authors/{author}/marks/undo', self.undo)
        app.router.add_get('/api/authors/{author}/marks/progress', self.progress)
        app.router.add_put(
            '/api/authors/{author}/media/{media_id}/position', self.position
        )
        app.on_cleanup.append(self.close)

    async def close(self, app: web.Application) -> None:
        del app
        await self.coordinator.close()

    async def mark(self, request: web.Request) -> web.Response:
        body = await _read_update(request, _MARK_REQUEST)
        return await asyncio.to_thread(
            self._mark, _author_name(request), request.match_info['post_id'], body
        )

    def _mark(self, author: str, post_id: str, body: api.MarkRequest) -> web.Response:
        match body:
            case api.SeenMarkRequest(seen=seen):
                result = self.reader.set_seen(author, post_id, seen=seen)
            case api.FavoriteMarkRequest(favorite=favorite):
                result = self.reader.set_favorite(author, post_id, favorite=favorite)
        if result is None:
            raise web.HTTPNotFound
        return model_response(
            api.MarkResult(
                post=post_response(author, result.post),
                author=author_response(result.author),
            )
        )

    async def bulk(self, request: web.Request) -> web.Response:
        body = await _read_update(request, _BULK_REQUEST, bulk=True)
        post_ids = (
            frozenset(body.post_ids)
            if isinstance(body, api.ConfirmedBulkMarksRequest)
            else None
        )
        author = _author_name(request)
        count = await self._run_bulk(
            author,
            lambda progress: self.reader.set_seen_many(
                author,
                library_post_filters(body.filters),
                post_ids=post_ids,
                seen=body.seen,
                progress=progress,
            ),
        )
        return model_response(api.BulkMarksResult(count=count))

    async def selection(self, request: web.Request) -> web.Response:
        body = await _read_update(request, _SELECTION_REQUEST, bulk=True)
        author = _author_name(request)
        result = await self._run_bulk(
            author,
            lambda progress: self.reader.set_seen_selection(
                author, frozenset(body.post_ids), seen=body.seen, progress=progress
            ),
        )
        response = model_response(
            api.SelectionResult(count=result.count, undo=result.undo)
        )
        response.headers['Cache-Control'] = 'no-store'
        return response

    async def undo(self, request: web.Request) -> web.Response:
        body = await _read_update(request, _UNDO_REQUEST)
        author = _author_name(request)
        count = await self._run_bulk(
            author,
            lambda progress: self.reader.undo_seen_selection(
                author, body.undo, progress=progress
            ),
        )
        return model_response(api.BulkMarksResult(count=count))

    async def _run_bulk(
        self, author: str, operation: BulkOperation[_Result | None]
    ) -> _Result:
        if (await self._author_progress(author)).active:
            raise MarksBusyError
        result = await self.coordinator.run(author, operation)
        if result is None:
            raise web.HTTPNotFound
        return result

    async def progress(self, request: web.Request) -> web.Response:
        await require_empty_request(request)
        response = model_response(await self._author_progress(_author_name(request)))
        response.headers['Cache-Control'] = 'no-store'
        return response

    async def _author_progress(self, author: str) -> api.BulkMarksProgressResponse:
        # An active author is already known and the worker pool may be saturated.
        current = self.coordinator.progress(author)
        if current.active:
            return current
        if not await asyncio.to_thread(self.reader.has_author, author):
            raise web.HTTPNotFound
        return self.coordinator.progress(author)

    async def position(self, request: web.Request) -> web.Response:
        body = await _read_update(request, _POSITION_REQUEST)
        identity = decode_media_identity(request.match_info['media_id'])
        return await asyncio.to_thread(
            self._position, _author_name(request), identity, body
        )

    def _position(
        self, author: str, identity: MediaIdentity, body: api.PositionRequest
    ) -> web.Response:
        item = self.reader.set_position(author, identity, body.seconds, body.duration)
        if item is None:
            raise web.HTTPNotFound
        return model_response(media_item_response(author, item))
