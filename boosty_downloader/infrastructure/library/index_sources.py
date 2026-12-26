"""Validated canonical records and file fingerprints for index projection."""

from __future__ import annotations

import os
from copy import deepcopy
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from stat import S_ISDIR, S_ISREG
from typing import TYPE_CHECKING, Final

from boosty_downloader.domain.library import LibraryPost, PostAccess, PostOverview
from boosty_downloader.domain.library_marks import PostMarks
from boosty_downloader.domain.post_folder import (
    get_post_id_prefix,
    parse_post_folder_id,
)
from boosty_downloader.domain.stored_post import LockedPost
from boosty_downloader.infrastructure.library._author_json import (
    decode_author_record,
    decode_locked_posts,
)
from boosty_downloader.infrastructure.library._index_cover import find_cover_path
from boosty_downloader.infrastructure.library._media_paths import is_link
from boosty_downloader.infrastructure.library._post_json import decode_post_record
from boosty_downloader.infrastructure.library._record_paths import (
    resolve_contained_path,
    validate_author_name,
)
from boosty_downloader.infrastructure.library._viewer_json import (
    ViewerSnapshot,
    decode_viewer_snapshot,
)
from boosty_downloader.infrastructure.library.author_records import (
    AUTHOR_RECORD_FILENAME,
    AUTHOR_SERVICE_FOLDER,
    LOCKED_RECORD_FILENAME,
)
from boosty_downloader.infrastructure.library.errors import (
    AmbiguousPostFolderError,
    InvalidAuthorRecordError,
    InvalidPostRecordError,
    InvalidViewerRecordError,
)
from boosty_downloader.infrastructure.library.json_store import POST_RECORD_FILENAME
from boosty_downloader.infrastructure.library.post_marks import VIEWER_RECORD_FILENAME

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping
    from os import stat_result
    from pathlib import Path

    from boosty_downloader.domain.stored_post import AuthorInfo, StoredPost
    from boosty_downloader.infrastructure.library.author_records import LockedPostCache


_POST_FOLDER_DEPTH: Final = 2
_SOURCE_READ_ATTEMPTS: Final = 3
_NO_FOLLOW: Final = getattr(os, 'O_NOFOLLOW_ANY', getattr(os, 'O_NOFOLLOW', 0))


@dataclass(frozen=True, slots=True)
class SourceFingerprint:
    """The modification time in nanoseconds and byte length of one source file."""

    mtime_ns: int
    size: int


@dataclass(frozen=True, slots=True)
class AuthorSource:
    """One author's display information and independent access observations."""

    author: str
    info: AuthorInfo | None = None
    locked_posts: Mapping[str, LockedPost] = field(
        default_factory=dict[str, LockedPost]
    )
    author_fingerprint: SourceFingerprint | None = None
    locked_fingerprint: SourceFingerprint | None = None


@dataclass(frozen=True, slots=True)
class PostSource:
    """A complete post snapshot; cover paths are relative to the library root."""

    post: LibraryPost
    marks: PostMarks = field(default_factory=PostMarks)
    record_fingerprint: SourceFingerprint | None = None
    marks_fingerprint: SourceFingerprint | None = None
    cover_path: str | None = None
    seen_revision: int = 0


@dataclass(frozen=True, slots=True)
class _ResolvedSource:
    path: Path
    target: Path
    info: stat_result


@dataclass(frozen=True, slots=True)
class _SourceFile:
    data: bytes
    fingerprint: SourceFingerprint
    path_info: stat_result


def _fingerprint(info: stat_result) -> SourceFingerprint:
    return SourceFingerprint(info.st_mtime_ns, info.st_size)


def scan_authors(root: Path) -> Iterator[AuthorSource]:
    """Read proven author folders once, without creating files or opening old caches."""
    root = root.resolve()
    if not _source_directory(root, root):
        return
    for folder in sorted(root.iterdir()):
        if folder.name == AUTHOR_SERVICE_FOLDER or not _source_directory(
            root, folder, strict=False
        ):
            continue
        source = _read_author(root, folder)
        if (
            source.author_fingerprint
            or source.locked_fingerprint
            or _has_records(root, folder)
        ):
            validate_author_name(folder.name)
            yield source


def read_author_source(
    root: Path, author: str, *, cache: LockedPostCache | None = None
) -> AuthorSource:
    """Read one author's records directly, without scanning post folders."""
    root = root.resolve()
    validate_author_name(author)
    folder = root / author
    _source_directory(root, folder)
    return _read_author(root, folder, cache)


def read_locked_fingerprint(root: Path, author: str) -> SourceFingerprint | None:
    """Capture the access file version before a canonical observation changes."""
    root = root.resolve()
    validate_author_name(author)
    service = _source_directory(root, root / author / AUTHOR_SERVICE_FOLDER)
    if service is None:
        return None
    source = _resolve_child(root, service, LOCKED_RECORD_FILENAME)
    if source is None:
        return None
    _require_regular_file(source)
    return _fingerprint(source.info)


def read_post_source(
    root: Path, folder: str, *, locked_post: LockedPost | None = None
) -> PostSource | None:
    """Read one known post folder with fresh viewing marks and an access overlay."""
    source = read_post_source_with_observations(
        root, folder, {locked_post.post.id: locked_post} if locked_post else {}
    )
    if source is not None and locked_post is not None:
        _check_overlay_identity(source, locked_post)
    return source


def read_post_source_with_observations(
    root: Path, folder: str, observations: Mapping[str, LockedPost]
) -> PostSource | None:
    """Select an access overlay by the decoded record's full identity."""
    root = root.resolve()
    target = _source_directory(root, _known_post_folder(root, folder))
    if target is None:
        return None
    return _read_post(root, target, folder, observations)


def _known_post_folder(root: Path, folder: str) -> Path:
    relative = PurePosixPath(folder)
    if (
        len(relative.parts) != _POST_FOLDER_DEPTH
        or relative.as_posix() != folder
        or relative.is_absolute()
        or '..' in relative.parts
        or parse_post_folder_id(relative.name) is None
    ):
        message = f'Invalid relative post folder: {folder!r}'
        raise ValueError(message)
    validate_author_name(relative.parts[0])
    return root / folder


def _check_overlay_identity(source: PostSource, locked: LockedPost) -> None:
    record = source.post.record
    if (
        record is None
        or record.post.author != locked.post.author
        or record.post.id != locked.post.id
    ):
        message = 'Access observation belongs to another post'
        raise InvalidPostRecordError(message)


def locked_post_source(root: Path, locked: LockedPost) -> PostSource:
    """Project an access observation that has no saved post body."""
    post = LibraryPost(
        PostOverview(deepcopy(locked.post), PostAccess.locked),
        teaser_path=locked.teaser_path,
        teaser_thumbnail_path=locked.teaser_thumbnail_path,
    )
    return PostSource(post=post, cover_path=find_cover_path(root.resolve(), post))


def _read_author(
    root: Path, folder: Path, cache: LockedPostCache | None = None
) -> AuthorSource:
    service = _source_directory(root, folder / AUTHOR_SERVICE_FOLDER)
    if service is None:
        return AuthorSource(folder.name)
    author = _read_source(root, service, AUTHOR_RECORD_FILENAME)
    locked, fingerprint = _read_access(root, service, cache)
    relative = service.path.relative_to(root).as_posix()
    info = _decode_author(author, relative)
    if info is not None and info.author != folder.name:
        message = f'{relative}/{AUTHOR_RECORD_FILENAME}: Author record belongs to another author'
        raise InvalidAuthorRecordError(message)
    return AuthorSource(
        author=folder.name,
        info=info,
        locked_posts=locked,
        author_fingerprint=author.fingerprint if author else None,
        locked_fingerprint=fingerprint,
    )


def _decode_author(source: _SourceFile | None, relative: str) -> AuthorInfo | None:
    try:
        return decode_author_record(source.data) if source else None
    except InvalidAuthorRecordError as error:
        message = f'{relative}/{AUTHOR_RECORD_FILENAME}: {error}'
        raise type(error)(message) from error


def _read_access(
    root: Path, service: _ResolvedSource, cache: LockedPostCache | None
) -> tuple[Mapping[str, LockedPost], SourceFingerprint | None]:
    path = service.path / LOCKED_RECORD_FILENAME
    if cache is not None:
        current = _resolve_child(root, service, LOCKED_RECORD_FILENAME)
        if current is None:
            return {}, None
        _require_regular_file(current)
        cached = cache.lookup(path, current.info)
        if cached is not None:
            return cached, _fingerprint(current.info)
    source = _read_source(root, service, LOCKED_RECORD_FILENAME)
    if source is None:
        return {}, None
    try:
        posts = decode_locked_posts(source.data, author=service.path.parent.name)
    except InvalidAuthorRecordError as error:
        message = f'{path.relative_to(root).as_posix()}: {error}'
        raise type(error)(message) from error
    if cache is not None:
        # Windows can report different ctimes for a path and its open descriptor.
        cache.remember(path, source.path_info, posts)
    return posts, source.fingerprint


def _has_records(root: Path, folder: Path) -> bool:
    return any(
        _optional_lstat(post.path / POST_RECORD_FILENAME) is not None
        for post in _post_folders(root, folder)
    )


def _post_folders(root: Path, author_folder: Path) -> Iterator[_ResolvedSource]:
    author = _source_directory(root, author_folder)
    if author is None:
        return
    with os.scandir(author_folder) as entries:
        names = sorted(entry.name for entry in entries)
    for name in names:
        if parse_post_folder_id(name) is None:
            continue
        source = _resolve_child(root, author, name)
        if source is not None and S_ISDIR(source.info.st_mode):
            yield source


def scan_posts(root: Path, author: AuthorSource) -> Iterator[PostSource]:
    """Stream independent records with newer access observations and saved marks."""
    root = root.resolve()
    validate_author_name(author.author)
    remaining_locked = dict(author.locked_posts)
    seen: set[str] = set()
    for folder in _post_folders(root, root / author.author):
        relative = f'{author.author}/{folder.path.name}'
        source = _read_post(root, folder, relative, remaining_locked)
        if source is None:
            continue
        post_id = source.post.overview.post.id
        if post_id in seen:
            message = f'Multiple post folders for {author.author}/{post_id}'
            raise AmbiguousPostFolderError(message)
        seen.add(post_id)
        remaining_locked.pop(post_id, None)
        yield source
    for locked in remaining_locked.values():
        yield locked_post_source(root, locked)


def _read_post(
    root: Path, folder: _ResolvedSource, relative: str, locked: Mapping[str, LockedPost]
) -> PostSource | None:
    source = _read_source(root, folder, POST_RECORD_FILENAME)
    if source is None:
        return None
    record = _decode_post(source, relative)
    observation = locked.get(record.post.id)
    if observation is not None and observation.post.author != record.post.author:
        message = 'Access observation belongs to another post'
        raise InvalidPostRecordError(message)
    post = _library_post(relative, record, observation)
    marks = _read_source(root, folder, VIEWER_RECORD_FILENAME)
    decoded_marks = _decode_marks(marks, record, relative)
    _check_folder_identity(folder)
    return PostSource(
        post=post,
        marks=decoded_marks.marks,
        seen_revision=decoded_marks.seen_revision,
        record_fingerprint=source.fingerprint,
        marks_fingerprint=marks.fingerprint if marks else None,
        cover_path=find_cover_path(root, post, resolved_folder=folder.target),
    )


def _decode_post(source: _SourceFile, relative: str) -> StoredPost:
    try:
        record = decode_post_record(source.data)
        prefix = get_post_id_prefix(record.post.id)
    except ValueError as error:
        message = f'{relative}/{POST_RECORD_FILENAME}: {error}'
        if isinstance(error, InvalidPostRecordError):
            raise type(error)(message) from error
        raise InvalidPostRecordError(message) from error
    author, _, folder = relative.partition('/')
    if record.post.author != author or parse_post_folder_id(folder) != prefix:
        message = f'{relative}/{POST_RECORD_FILENAME}: Post record does not match its author and folder'
        raise InvalidPostRecordError(message)
    return record


def _library_post(
    relative: str, record: StoredPost, locked: LockedPost | None
) -> LibraryPost:
    metadata = deepcopy(locked.post) if locked is not None else record.post
    access = PostAccess.locked if locked is not None else PostAccess.open
    return LibraryPost(
        overview=PostOverview(metadata, access),
        record=record,
        folder=relative,
        teaser_path=locked.teaser_path if locked is not None else None,
        teaser_thumbnail_path=locked.teaser_thumbnail_path
        if locked is not None
        else None,
    )


def _decode_marks(
    source: _SourceFile | None, record: StoredPost, relative: str
) -> ViewerSnapshot:
    if source is None:
        return ViewerSnapshot()
    try:
        return decode_viewer_snapshot(
            source.data, author=record.post.author, post_id=record.post.id
        )
    except InvalidViewerRecordError as error:
        message = f'{relative}/{VIEWER_RECORD_FILENAME}: {error}'
        raise type(error)(message) from error


def _optional_lstat(path: Path) -> stat_result | None:
    try:
        return path.lstat()
    except FileNotFoundError:
        return None


def _resolve_source(root: Path, path: Path) -> _ResolvedSource | None:
    resolved = resolve_contained_path(root, path)
    info = _optional_lstat(path)
    if info is None:
        return None
    if is_link(info):
        resolved = resolve_contained_path(root, path, strict=True)
        info = resolved.stat()
    return _ResolvedSource(path, resolved, info)


def _check_folder_identity(folder: _ResolvedSource) -> None:
    current = folder.target.lstat()
    if (
        not S_ISDIR(current.st_mode)
        or is_link(current)
        or not os.path.samestat(folder.info, current)
        or (
            folder.path != folder.target
            and not os.path.samestat(folder.info, folder.path.stat())
        )
    ):
        message = f'Library source directory changed while being read: {folder.path}'
        raise OSError(message)


def _resolve_child(
    root: Path, folder: _ResolvedSource, name: str
) -> _ResolvedSource | None:
    # Only ordinary children of the same directory can reuse its containment check.
    path = folder.path / name
    expected = _optional_lstat(path)
    _check_folder_identity(folder)
    if expected is None:
        return None
    if is_link(expected) or folder.path != folder.target:
        return _resolve_source(root, path)
    return _ResolvedSource(path, path, expected)


def _read_source(root: Path, folder: _ResolvedSource, name: str) -> _SourceFile | None:
    """Revalidate a concurrently published file in the same library directory."""
    for attempt in range(_SOURCE_READ_ATTEMPTS):
        resolved = _resolve_child(root, folder, name)
        if resolved is None:
            if attempt == 0:
                return None
            break
        source = _read_checked_file(resolved)
        if source is not None:
            return source
    message = f'Library source changed while being read: {folder.path / name}'
    raise OSError(message)


def _require_regular_file(resolved: _ResolvedSource) -> None:
    if not S_ISREG(resolved.info.st_mode):
        message = f'Library source must be an ordinary file: {resolved.target}'
        raise ValueError(message)


def _read_checked_file(resolved: _ResolvedSource) -> _SourceFile | None:
    """Never read bytes from a descriptor that belongs to a different file."""
    _require_regular_file(resolved)
    path, expected = resolved.target, resolved.info
    flags = os.O_RDONLY | _NO_FOLLOW | getattr(os, 'O_NONBLOCK', 0)
    descriptor = os.open(path, flags)
    with os.fdopen(descriptor, 'rb', buffering=0) as source:
        actual = os.fstat(source.fileno())
        if not S_ISREG(actual.st_mode) or not os.path.samestat(expected, actual):
            return None
        return _SourceFile(source.read(), _fingerprint(actual), expected)


def _source_directory(
    root: Path, path: Path, *, strict: bool = True
) -> _ResolvedSource | None:
    source = _resolve_source(root, path)
    if source is None or S_ISDIR(source.info.st_mode):
        return source
    if not strict:
        return None
    message = f'Library source must be a directory: {path}'
    raise NotADirectoryError(message)
