"""Rebuilds identify damaged records and reject directories replaced during a scan."""

from __future__ import annotations

import os
from contextlib import contextmanager
from typing import TYPE_CHECKING

import pytest
from unit.library import index_test

from boosty_downloader.domain.library import PostFilters
from boosty_downloader.domain.library_media import MediaIdentity
from boosty_downloader.domain.stored_post import LockedPost
from boosty_downloader.infrastructure.library import index_sources
from boosty_downloader.infrastructure.library._post_json import encode_post_record
from boosty_downloader.infrastructure.library.errors import (
    InvalidPostRecordError,
    InvalidViewerRecordError,
    UnsupportedPostSchemaError,
    UnsupportedViewerSchemaError,
)
from boosty_downloader.infrastructure.library.index import LibraryIndex
from boosty_downloader.infrastructure.library.index_sources import (
    SourceFingerprint,
    read_author_source,
    read_post_source,
)
from boosty_downloader.infrastructure.library.reader import JsonLibraryReader

if TYPE_CHECKING:
    from collections.abc import Generator
    from pathlib import Path

    from unit.library.index_test import LibraryFixture

    from boosty_downloader.domain.stored_post import StoredPost

library = index_test.library


@pytest.mark.parametrize(
    ('filename', 'contents', 'expected'),
    [
        ('post.json', b'{"post":', InvalidPostRecordError),
        ('viewer.json', b'{"marks":', InvalidViewerRecordError),
        ('post.json', b'{"schema_version": 111}', UnsupportedPostSchemaError),
        ('viewer.json', b'{"schema_version": 111}', UnsupportedViewerSchemaError),
    ],
)
def test_damaged_record_reports_relative_filename_and_preserves_error_type(
    library: LibraryFixture, filename: str, contents: bytes, expected: type[ValueError]
) -> None:
    index = LibraryIndex(library.root)
    index.rebuild()
    path = library.root / library.folder / filename
    path.write_bytes(contents)

    for action in (index.synchronize, index.rebuild):
        with pytest.raises(expected) as caught:
            action()
        assert type(caught.value) is expected
        assert path.relative_to(library.root).as_posix() in str(caught.value)
        assert str(library.root) not in str(caught.value)
        assert isinstance(caught.value.__cause__, expected)


def test_direct_read_reports_record_name_for_wrong_post(
    library: LibraryFixture,
) -> None:
    path = library.root / library.folder / 'viewer.json'
    path.write_bytes(path.read_bytes().replace(b'abcdefgh-first', b'abcdefgh-next'))

    with pytest.raises(InvalidViewerRecordError, match='another post') as caught:
        read_post_source(library.root, library.folder)
    assert f'{library.folder}/viewer.json' in str(caught.value)
    assert str(library.root) not in str(caught.value)


@pytest.mark.parametrize('replaced', ['author', 'post'])
def test_record_and_marks_must_come_from_same_directory(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch, replaced: str
) -> None:
    folder = library.root / library.folder
    directory = folder.parent if replaced == 'author' else folder
    decode = index_sources.decode_post_record

    def replace_folder(data: bytes) -> StoredPost:
        record = decode(data)
        directory.rename(directory.with_name('original'))
        folder.mkdir(parents=True)
        (folder / 'viewer.json').write_bytes(b'other directory')
        return record

    monkeypatch.setattr(index_sources, 'decode_post_record', replace_folder)
    with pytest.raises(OSError, match='directory changed'):
        read_post_source(library.root, library.folder)


@contextmanager
def _publish_on_open(
    source: Path, data: bytes, *, replace_at: int = 1
) -> Generator[None]:
    replacement = source.with_suffix('.next')
    replacement.write_bytes(data)
    open_file = os.open
    reads = 0

    def publish(path: Path, flags: int, mode: int = 0o777) -> int:
        nonlocal reads
        if path == source:
            reads += 1
            if reads == replace_at:
                replacement.replace(source)
        return open_file(path, flags, mode)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(os, 'open', publish)
        yield
    assert not replacement.exists()


@pytest.mark.parametrize('replace_at', [1, 2], ids=['initial', 'projection'])
def test_position_survives_atomic_post_publication(
    library: LibraryFixture, replace_at: int
) -> None:
    reader = JsonLibraryReader(library.root)
    reader.prepare()
    source = library.root / library.folder / 'post.json'
    library.record.post.title = 'New edition'
    identity = MediaIdentity(index_test.POST_ID, index_test.AUDIO_ID)
    data = encode_post_record(library.record)
    with _publish_on_open(source, data, replace_at=replace_at):
        assert reader.set_position('writer', identity, 40, 60) is not None

    rows = reader.list_posts('writer', PostFilters()).rows
    assert rows[0].overview.post.title == 'New edition'
    marks = reader.get_marks('writer', index_test.POST_ID)
    assert marks is not None
    assert marks.positions[index_test.AUDIO_ID].seconds == 40
    assert reader.prepare().posts_updated == 0


@pytest.mark.parametrize('filename', ['viewer.json', 'author.json', 'locked.json'])
def test_atomic_replacement_records_the_new_fingerprint(
    library: LibraryFixture, filename: str
) -> None:
    library.store.save_locked_post(LockedPost(library.record.post, index_test.NOW))
    folder = (
        library.folder if filename == 'viewer.json' else 'writer/.boosty-downloader'
    )
    source = library.root / folder / filename
    with _publish_on_open(source, source.read_bytes() + b'\n'):
        author = read_author_source(library.root, 'writer')
        post = read_post_source(library.root, library.folder)
    assert post is not None
    fingerprints = {
        'viewer.json': post.marks_fingerprint,
        'author.json': author.author_fingerprint,
        'locked.json': author.locked_fingerprint,
    }
    info = source.stat()
    assert fingerprints[filename] == SourceFingerprint(info.st_mtime_ns, info.st_size)


def test_revalidation_rejects_a_replaced_post_directory(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = library.root / library.folder
    source = folder / 'post.json'
    open_file = os.open

    def replace_parent(path: Path, flags: int) -> int:
        if path == source:
            folder.rename(folder.with_name('original'))
            folder.mkdir()
            path.write_bytes(b'other file')
        return open_file(path, flags)

    monkeypatch.setattr(os, 'open', replace_parent)
    with pytest.raises(OSError, match='directory changed'):
        read_post_source(library.root, library.folder)


@pytest.mark.parametrize('filename', ['post.json', 'viewer.json'])
def test_repeated_replacement_never_trusts_an_unchecked_file(
    library: LibraryFixture, monkeypatch: pytest.MonkeyPatch, filename: str
) -> None:
    source = library.root / library.folder / filename
    open_file = os.open

    def replace_source(path: Path, flags: int) -> int:
        if path == source:
            path.replace(path.with_suffix('.original'))
            path.write_bytes(b'other file')
        return open_file(path, flags)

    monkeypatch.setattr(os, 'open', replace_source)
    with pytest.raises(OSError, match='source changed'):
        read_post_source(library.root, library.folder)
