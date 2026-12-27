"""Resolve authored Boosty post links without choosing a storage implementation."""

from __future__ import annotations

import posixpath
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final
from unicodedata import category
from urllib.parse import quote, unquote, urlsplit

from boosty_downloader.domain.library import PostIdentity
from boosty_downloader.domain.library_errors import LibraryReadError
from boosty_downloader.domain.post_data_chunks import PostDataChunkText
from boosty_downloader.domain.post_folder import parse_post_folder_id
from boosty_downloader.domain.stored_post import ListBlock, TextBlock

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator

    from boosty_downloader.application.ports import LinkResolver
    from boosty_downloader.domain.stored_post import Block, ListItem, StoredPost

_INVALID_PERCENT: Final = re.compile(r'%(?![0-9a-fA-F]{2})')
_SUFFIX_START: Final = re.compile(r'[?#]')
_POST_HOST: Final = 'boosty.to'
_POST_SCHEMES: Final = frozenset({'http', 'https'})


@dataclass(frozen=True, slots=True)
class PostLink:
    """A complete post identity and the original query/fragment suffix."""

    identity: PostIdentity
    suffix: str = ''


def _decode_component(value: str) -> str | None:
    try:
        decoded = unquote(value, errors='strict')
    except UnicodeDecodeError:
        return None
    if (
        not decoded
        or decoded in {'.', '..'}
        or decoded != decoded.strip()
        or not decoded.isprintable()
        or any(character in decoded for character in '/\\')
    ):
        return None
    return decoded


def _post_identity(path: str) -> PostIdentity | None:
    match path.split('/'):
        case ['', author_component, 'posts', id_component]:
            author = _decode_component(author_component)
            post_id = _decode_component(id_component)
        case _:
            return None
    if author is None or post_id is None:
        return None
    return PostIdentity(author, post_id)


def parse_post_link(href: str) -> PostLink | None:
    """Recognize exact Boosty post URLs without normalizing ambiguous spellings."""
    if (
        not href.isprintable()
        or any(character.isspace() for character in href)
        or '\\' in href
        or _INVALID_PERCENT.search(href)
    ):
        return None
    try:
        parsed = urlsplit(href)
    except ValueError:
        return None
    if parsed.scheme not in _POST_SCHEMES or parsed.netloc.lower() != _POST_HOST:
        return None
    identity = _post_identity(parsed.path)
    if identity is None:
        return None
    suffix = _SUFFIX_START.search(href)
    return PostLink(identity, href[suffix.start() :] if suffix else '')


def has_post_links(record: StoredPost) -> bool:
    """Identify pages whose authored links may change as the library grows."""
    return any(parse_post_link(href) is not None for href, _ in _links(record.blocks))


def has_visible_caption(text: str) -> bool:
    """Whitespace and formatting controls alone leave no visible link text."""
    return any(not char.isspace() and category(char) != 'Cf' for char in text)


def unlabelled_links(record: StoredPost) -> set[str]:
    """Find destinations with no visible caption anywhere in the post."""
    blank: set[str] = set()
    labelled: set[str] = set()
    for href, text in _links(record.blocks):
        if has_visible_caption(text):
            labelled.add(href)
        else:
            blank.add(href)
    return blank - labelled


def _links(blocks: Iterable[Block]) -> Iterator[tuple[str, str]]:
    for block in blocks:
        if isinstance(block, TextBlock):
            for part in block.fragments:
                if isinstance(part, PostDataChunkText.TextFragment) and part.link_url:
                    yield part.link_url, part.text
        elif isinstance(block, ListBlock):
            yield from _list_links(block.items)


def _list_links(items: Iterable[ListItem]) -> Iterator[tuple[str, str]]:
    for item in items:
        yield from _links(item.data)
        yield from _list_links(item.nested_items)


def _is_library_folder(folder: str) -> bool:
    author, separator, name = folder.partition('/')
    if not separator or not author.isprintable():
        return False
    if any(part in {'', '.', '..'} for part in folder.split('/')):
        return False
    if any(char in '\\:' or category(char) == 'Cs' for char in folder):
        return False
    # Existing post names may contain C1 controls. Local links percent-encode
    # the title and must still reach the original folder after a rename.
    if any(category(char) == 'Cc' for char in folder):
        return parse_post_folder_id(name) is not None
    return True


def _target_folder(resolver: LinkResolver, identity: PostIdentity) -> str | None:
    try:
        folder = resolver.post_folder(identity.author, identity.post_id)
    except LibraryReadError:
        return None
    if (
        folder is None
        or not _is_library_folder(folder)
        or folder.partition('/')[0] != identity.author
    ):
        return None
    return folder


class ViewerPostLinks:
    """Build viewer routes for targets with a saved body, keeping other links remote."""

    def __init__(self, resolver: LinkResolver) -> None:
        self._resolver = resolver

    def __call__(self, href: str) -> str:
        link = parse_post_link(href)
        if link is None or _target_folder(self._resolver, link.identity) is None:
            return href
        author = quote(link.identity.author, safe='')
        post_id = quote(link.identity.post_id, safe='')
        return f'/a/{author}/p/{post_id}{link.suffix}'


class SavedPostLinks:
    """Resolve one saved page's links and remember targets still unavailable."""

    def __init__(self, resolver: LinkResolver, source_folder: str) -> None:
        if not _is_library_folder(source_folder):
            message = 'A saved post source needs a portable library-relative folder'
            raise ValueError(message)
        self._resolver = resolver
        self._source_folder = source_folder
        self._unresolved: set[PostIdentity] = set()

    @property
    def unresolved(self) -> frozenset[PostIdentity]:
        """Independent identities of recognized links left on Boosty in this page."""
        return frozenset(self._unresolved)

    def __call__(self, href: str) -> str:
        link = parse_post_link(href)
        if link is None:
            return href
        folder = _target_folder(self._resolver, link.identity)
        if folder is None:
            self._unresolved.add(link.identity)
            return href
        relative = posixpath.relpath(f'/{folder}/post.html', f'/{self._source_folder}')
        return quote(relative, safe='/') + link.suffix
