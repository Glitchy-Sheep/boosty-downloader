"""Strict query-string parsing shared by viewer post and media selections."""

from __future__ import annotations

from typing import TYPE_CHECKING, Final, TypeVar

from pydantic import ValidationError

from boosty_downloader.domain.library import LibraryContentKind, PostOrder
from boosty_downloader.domain.library import PostFilters as LibraryPostFilters
from boosty_downloader.domain.library_media import LibraryMediaView
from boosty_downloader.domain.library_media import MediaFilters as LibraryMediaFilters
from boosty_downloader.viewer import api_models as api

if TYPE_CHECKING:
    from multidict import MultiMapping

    from boosty_downloader.domain.library_media import MediaSelection


class InvalidQueryError(ValueError):
    """A supplied filter is unknown, repeated or invalid."""


_BOOLEAN_FILTERS: Final = frozenset({'unseen', 'fav', 'locked', 'incomplete'})
_KINDS: Final = {
    'images': LibraryContentKind.image,
    'videos': LibraryContentKind.video,
    'files': LibraryContentKind.file,
    'audio': LibraryContentKind.audio,
}
_VIEWS: Final[dict[api.MediaView, LibraryMediaView]] = {
    'all': LibraryMediaView.all,
    'images': LibraryMediaView.image,
    'videos': LibraryMediaView.video,
    'audio': LibraryMediaView.audio,
    'files': LibraryMediaView.file,
}
_Filters = TypeVar('_Filters', api.PostFilters, api.MediaFilters)


def parse_post_filters(query: MultiMapping[str]) -> api.PostFilters:
    """Reject ambiguous keys; HTTP booleans use only the explicit 0/1 form."""
    return _parse_filters(query, api.PostFilters)


def parse_media_filters(query: MultiMapping[str]) -> api.MediaFilters:
    """Validate media views, exact tags, order and explicit boolean filters."""
    return _parse_filters(query, api.MediaFilters)


def _parse_filters(query: MultiMapping[str], model: type[_Filters]) -> _Filters:
    values: dict[str, str | bool | list[str]] = {}
    for key in dict.fromkeys(query):
        items = query.getall(key)
        values[key] = _filter_value(key, items[0]) if len(items) == 1 else items
    try:
        return model.model_validate(values)
    except ValidationError as error:
        message = 'Invalid filters.'
        raise InvalidQueryError(message) from error


def _filter_value(key: str, value: str) -> str | bool:
    if key in _BOOLEAN_FILTERS:
        if value not in {'0', '1'}:
            message = 'Boolean filters must be 0 or 1.'
            raise InvalidQueryError(message)
        return value == '1'
    return value


def library_post_filters(filters: api.PostFilters) -> LibraryPostFilters:
    """Map the HTTP vocabulary to storage-independent browsing filters."""
    kind = None
    if isinstance(filters.kind, list):
        kind = tuple(_KINDS[item] for item in filters.kind)
    elif filters.kind is not None:
        kind = _KINDS[filters.kind]
    return LibraryPostFilters(
        text=filters.q,
        kind=kind,
        unseen_only=filters.unseen,
        favorites_only=filters.fav,
        tag=tuple(filters.tag) if isinstance(filters.tag, list) else filters.tag,
        locked_only=filters.locked,
        incomplete_only=filters.incomplete,
        order=PostOrder(filters.order),
    )


def library_media_view(view: api.MediaView | list[api.MediaKind]) -> MediaSelection:
    """Translate the media screen's plural names into domain view values."""
    if isinstance(view, list):
        return tuple(_VIEWS[item] for item in view)
    return _VIEWS[view]


def library_media_filters(filters: api.MediaFilters) -> LibraryMediaFilters:
    """Keep media predicates separate from the selected view."""
    return LibraryMediaFilters(
        unseen_only=filters.unseen,
        favorites_only=filters.fav,
        tag=tuple(filters.tag) if isinstance(filters.tag, list) else filters.tag,
        order=PostOrder(filters.order),
    )
