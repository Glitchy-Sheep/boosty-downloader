"""Coordinate independent commands without adding files to a portable library."""

from __future__ import annotations

import os
import sys
from contextlib import ExitStack, contextmanager
from typing import TYPE_CHECKING

from boosty_downloader.infrastructure.library._record_paths import get_author_folder
from boosty_downloader.infrastructure.library.library_format import LIBRARY_MARKER_PATH

if sys.platform == 'win32':
    import msvcrt
    from zlib import crc32
else:
    import fcntl

if TYPE_CHECKING:
    from collections.abc import Generator
    from pathlib import Path


class LibraryLockError(OSError):
    """The library cannot be updated exclusively."""


@contextmanager
def content_writer(root: Path) -> Generator[None]:
    """Only one download or render may modify post records in this library."""
    with _write_lock(root.resolve(), author=None) as locked:
        if not locked:
            message = f'Cannot lock the missing library at {root}. Retry the command.'
            raise LibraryLockError(message)
        yield


@contextmanager
def mark_writer(root: Path, author: str) -> Generator[bool]:
    """Serialize viewing changes per author across readers and cache locations."""
    with _write_lock(root.resolve(), author=author) as locked:
        yield locked


@contextmanager
def _write_lock(root: Path, *, author: str | None) -> Generator[bool]:
    directory = root if author is None else get_author_folder(root, author)
    with ExitStack() as stack:
        try:
            _acquire(stack, root, directory, author)
        except FileNotFoundError:
            yield False
            return
        except BlockingIOError as error:
            message = f'Another download or render is writing to {root}. Retry when it finishes.'
            raise LibraryLockError(message) from error
        except OSError as error:
            message = f'Cannot lock {directory} for writing: {error}'
            raise LibraryLockError(message) from error
        yield True


def _acquire(stack: ExitStack, root: Path, directory: Path, author: str | None) -> None:
    if sys.platform == 'win32':
        descriptor = os.open(root / LIBRARY_MARKER_PATH, os.O_RDONLY | os.O_BINARY)
        stack.callback(os.close, descriptor)
        _lock_marker(descriptor, author)
        directory.stat()
    else:
        descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        stack.callback(os.close, descriptor)
        flags = fcntl.LOCK_EX if author is not None else fcntl.LOCK_EX | fcntl.LOCK_NB
        fcntl.flock(descriptor, flags)
        if not os.path.samestat(directory.stat(), os.fstat(descriptor)):
            message = 'Library directory changed while acquiring the lock'
            raise OSError(message)


if sys.platform == 'win32':

    def _lock_marker(descriptor: int, author: str | None) -> None:
        # Byte ranges beyond the marker never interfere with normal reads.
        slot = (
            0 if author is None else 1 + crc32(author.casefold().encode()) % (1 << 30)
        )
        os.lseek(descriptor, 4096 + slot, os.SEEK_SET)
        try:
            mode = msvcrt.LK_NBLCK if author is None else msvcrt.LK_LOCK
            msvcrt.locking(descriptor, mode, 1)
        except PermissionError as error:
            if author is not None:
                raise
            raise BlockingIOError from error
