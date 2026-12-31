"""Boosty API client for accessing content."""

from __future__ import annotations

import asyncio
import json
from http import HTTPStatus
from typing import TYPE_CHECKING, cast

from aiohttp import ClientError, ContentTypeError
from aiolimiter import AsyncLimiter
from pydantic import ValidationError
from yarl import URL

from boosty_downloader.infrastructure.boosty_api.core.endpoints import (
    BOOSTY_DEFAULT_BASE_URL,
)
from boosty_downloader.infrastructure.boosty_api.models.blog import BlogInfoDTO
from boosty_downloader.infrastructure.boosty_api.models.post.extra import Extra
from boosty_downloader.infrastructure.boosty_api.models.post.post import PostDTO
from boosty_downloader.infrastructure.boosty_api.models.post.posts_request import (
    PostsResponse,
    SkippedPost,
)
from boosty_downloader.infrastructure.boosty_api.utils.filter_none_params import (
    filter_none_params,
)
from boosty_downloader.infrastructure.http_connector import CertificateVerificationError

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator, Mapping

    from aiohttp import ClientResponse
    from aiohttp_retry import RetryClient
    from pydantic_core import ErrorDetails


class BoostyAPIError(Exception):
    """Base class for all Boosty API related errors."""


class BoostyAPITransportError(BoostyAPIError):
    """Raised when a request or response cannot complete over the network."""


class BoostyAPINoUsernameError(BoostyAPIError):
    """Raised when no username is specified."""

    username: str

    def __init__(self, username: str) -> None:
        super().__init__(f'Username not found: {username}')
        self.username = username


class BoostyAPIInvalidUsernameError(BoostyAPIError):
    """Raised when Boosty rejects the username format."""

    username: str

    def __init__(self, username: str) -> None:
        super().__init__(f'Invalid username: {username}')
        self.username = username


class BoostyAPIUnauthorizedError(BoostyAPIError):
    """Raised when authorization error occurs, e.g when credentials is invalid."""


class BoostyAPIUnknownError(BoostyAPIError):
    """Raised when Boosty returns unexpected error."""

    details: str

    def __init__(self, status_code: int, details: str) -> None:
        super().__init__(f'Boosty returned unknown error[{status_code}]: {details}')
        self.details = details


class BoostyAPIInvalidPostReferenceError(BoostyAPIError):
    """Boosty rejected the author or post identifier in a single-post request."""


class BoostyAPINoPostError(BoostyAPIError):
    """Raised when the requested post does not exist in the author's blog."""

    def __init__(self, author_name: str, post_id: str) -> None:
        super().__init__(f'Post {post_id} not found in blog {author_name}')


class BoostyAPIValidationError(BoostyAPIError):
    """
    Raised when validation error occurs, e.g. when response data is invalid.

    It can happen if the API response structure changes.
    In that case the client should be updated to match the new structure.
    """

    errors: list[ErrorDetails]

    def __init__(self, errors: list[ErrorDetails]) -> None:
        super().__init__('Boosty API response validation error')
        self.errors = errors


def _check_blog_status(response: ClientResponse, author_name: str) -> None:
    if response.status == HTTPStatus.NOT_FOUND:
        raise BoostyAPINoUsernameError(author_name)
    if response.status == HTTPStatus.UNAUTHORIZED:
        raise BoostyAPIUnauthorizedError
    if response.status == HTTPStatus.BAD_REQUEST:
        raise BoostyAPIInvalidUsernameError(author_name)
    if response.status != HTTPStatus.OK:
        raise BoostyAPIUnknownError(
            response.status, f'Unexpected status code: {response.status}'
        )


async def _read_blog_info(response: ClientResponse, author_name: str) -> BlogInfoDTO:
    _check_blog_status(response, author_name)
    try:
        data = await response.json()
    except (ContentTypeError, json.JSONDecodeError) as error:
        raise BoostyAPIUnknownError(
            response.status, 'Non-JSON response from the API'
        ) from error
    try:
        return BlogInfoDTO.model_validate(data)
    except ValidationError as error:
        raise BoostyAPIValidationError(errors=error.errors()) from error


def _create_limiter(request_delay_seconds: float) -> AsyncLimiter | None:
    # aiolimiter expects max_rate and time_period to be positive.
    # For delays <1s, we use a 1-second window and scale the rate to avoid exceptions and ensure correct throttling.
    # For delays >=1s, we allow 1 request per delay period, matching the intended throttle.
    # Without this logic, certain values (e.g. delay=0.5) would cause aiolimiter to raise or throttle incorrectly.
    if request_delay_seconds > 0:
        if request_delay_seconds < 1:
            max_rate = 1 / request_delay_seconds
            time_period = 1
        else:
            max_rate = 1
            time_period = request_delay_seconds
        return AsyncLimiter(max_rate=max_rate, time_period=time_period)
    return None


# The largest page the API serves. Metadata-only walks use it: they touch
# no signed media links, so page freshness does not matter - speed does.
MAX_POSTS_PER_PAGE = 100


class BoostyAPIClient:
    """
    Main client class for the Boosty API.

    The session you provide to this class MUST NOT CONTAIN BASE URL.
    It should only contain headers and cookies. Base url is set internally.

    It handles the connection and makes requests to the API.
    To work with private/paid posts you need to provide valid authentication token and cookies in the session.
    """

    def __init__(
        self,
        session: RetryClient,
        request_delay_seconds: float = 0.0,
        base_url: URL | None = None,
    ) -> None:
        self._base_url = base_url or BOOSTY_DEFAULT_BASE_URL
        self.session = session
        self._limiter = _create_limiter(request_delay_seconds)

    async def _throttled_get(
        self,
        endpoint: str,
        params: Mapping[str, str] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> ClientResponse:
        url = URL(self._base_url) / endpoint.lstrip('/')

        if self._limiter:
            async with self._limiter:
                return await self.session.get(url, params=params, headers=headers)
        return await self.session.get(url, params=params, headers=headers)

    async def get_blog_info(self, author_name: str) -> BlogInfoDTO:
        """Read blog metadata, preserving valid fields when optional values are broken."""
        try:
            response = await self._throttled_get(f'blog/{author_name}')
            async with response:
                return await _read_blog_info(response, author_name)
        except CertificateVerificationError as error:
            raise BoostyAPITransportError(str(error)) from error
        except (ClientError, asyncio.TimeoutError) as error:
            message = 'Cannot read blog metadata from Boosty'
            raise BoostyAPITransportError(message) from error

    async def get_author_posts(
        self,
        author_name: str,
        limit: int,
        offset: str | None = None,
    ) -> PostsResponse:
        """
        Request to get posts from the specified author.

        The request supports pagination, so the response contains meta info.
        If you want to get all posts, you need to repeat the request with the offset of previous response
        until the 'is_last' field becomes True.
        """
        endpoint = f'blog/{author_name}/post/'

        posts_raw = await self._throttled_get(
            endpoint,
            params=filter_none_params(
                {
                    'offset': offset,
                    'limit': limit,
                },
            ),
        )
        if posts_raw.status == HTTPStatus.NOT_FOUND:
            raise BoostyAPINoUsernameError(author_name)

        # This will be returned if the user has creds but they're invalid/expired
        if posts_raw.status == HTTPStatus.UNAUTHORIZED:
            raise BoostyAPIUnauthorizedError

        # Boosty answers 400 (invalid_param) to a malformed blog name, e.g. an email
        if posts_raw.status == HTTPStatus.BAD_REQUEST:
            raise BoostyAPIInvalidUsernameError(author_name)

        if posts_raw.status != HTTPStatus.OK:
            raise BoostyAPIUnknownError(
                posts_raw.status, f'Unexpected status code: {posts_raw.status}'
            )

        # Status is OK here, so a non-JSON body means a broken response
        try:
            posts_data = await posts_raw.json()
        except (ContentTypeError, json.JSONDecodeError) as e:
            raise BoostyAPIUnknownError(
                posts_raw.status, 'Non-JSON response from the API'
            ) from e

        # Posts are validated one by one: a post this client can't parse
        # must not fail the page - the caller reports it and the run goes on.
        posts: list[PostDTO] = []
        skipped_posts: list[SkippedPost] = []
        for raw_post in posts_data['data']:
            try:
                posts.append(PostDTO.model_validate(raw_post))
            except ValidationError as e:  # noqa: PERF203 per-post isolation is the point here
                raw_info: dict[str, object] = (
                    cast('dict[str, object]', raw_post)
                    if isinstance(raw_post, dict)
                    else {}
                )
                skipped_posts.append(
                    SkippedPost(
                        post_id=str(raw_info.get('id', '<no id>')),
                        title=str(raw_info.get('title', '<no title>')),
                        errors=e.errors(),
                    )
                )

        # Pagination info is different: without it the walk can't continue,
        # so a broken 'extra' is still an error for the whole page.
        try:
            extra: Extra = Extra.model_validate(posts_data['extra'])
        except ValidationError as e:
            raise BoostyAPIValidationError(errors=e.errors()) from e

        return PostsResponse(
            posts=posts,
            extra=extra,
            skipped_posts=skipped_posts,
        )

    async def get_single_post(self, author_name: str, post_id: str) -> PostDTO:
        """
        Request one post directly: fresh signed urls in a single call.

        Used to find a post by url without walking the listing and to
        refresh expired signed links mid-run.
        """
        endpoint = f'blog/{author_name}/post/{post_id}'
        post_raw = await self._throttled_get(endpoint)

        if post_raw.status == HTTPStatus.NOT_FOUND:
            raise BoostyAPINoPostError(author_name, post_id)
        if post_raw.status == HTTPStatus.UNAUTHORIZED:
            raise BoostyAPIUnauthorizedError
        if post_raw.status == HTTPStatus.BAD_REQUEST:
            raise BoostyAPIInvalidPostReferenceError
        if post_raw.status != HTTPStatus.OK:
            raise BoostyAPIUnknownError(
                post_raw.status, f'Unexpected status code: {post_raw.status}'
            )

        # Status is OK here, so a non-JSON body means a broken response
        try:
            post_data = await post_raw.json()
        except (ContentTypeError, json.JSONDecodeError) as e:
            raise BoostyAPIUnknownError(
                post_raw.status, 'Non-JSON response from the API'
            ) from e

        # A single post has no page to survive on: a post this client
        # can't parse is an explicit error with the details to report.
        try:
            return PostDTO.model_validate(post_data)
        except ValidationError as e:
            raise BoostyAPIValidationError(errors=e.errors()) from e

    async def iterate_over_posts(
        self,
        author_name: str,
        # Small default on purpose: signed media links live 24 hours from
        # the listing fetch, and the download walk is sequential - a small
        # page keeps links fresh by the time their post's turn comes.
        # Metadata-only walks (check, dry-run) pass MAX_POSTS_PER_PAGE.
        posts_per_page: int = 5,
    ) -> AsyncGenerator[PostsResponse, None]:
        """
        Infinite generator iterating over posts of the specified author.

        The generator will yield all posts of the author, paginating internally.
        """
        offset = None
        while True:
            response = await self.get_author_posts(
                author_name,
                offset=offset,
                limit=posts_per_page,
            )
            yield response
            if response.extra.is_last:
                break
            offset = response.extra.offset
