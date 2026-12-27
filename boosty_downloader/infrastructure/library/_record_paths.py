"""Author directory and containment checks for library records."""

import re
from errno import ELOOP
from pathlib import Path
from stat import S_ISDIR

from boosty_downloader.domain.path_names import is_windows_device_name

_UNSAFE_AUTHOR_CHARACTERS = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')


def get_author_folder(root: Path, author: str) -> Path:
    """Locate an author under a resolved library root without creating folders."""
    validate_author_name(author)
    folder = root / author
    check_containment(root, folder)
    try:
        mode = folder.stat().st_mode
    except FileNotFoundError:
        return folder
    if not S_ISDIR(mode):
        msg = f'Author folder is not a directory: {folder}'
        raise NotADirectoryError(msg)
    return folder


def check_containment(root: Path, path: Path) -> None:
    """Reject paths that resolve outside an already resolved library root."""
    resolve_contained_path(root, path)


def resolve_contained_path(root: Path, path: Path, *, strict: bool = False) -> Path:
    """Return the resolved path only when it stays within the library root."""
    try:
        resolved = path.resolve(strict=strict)
    except RuntimeError as error:
        # Python before 3.13 reports symlink loops as RuntimeError.
        raise OSError(ELOOP, 'Cannot resolve library path', str(path)) from error
    if not resolved.is_relative_to(root):
        msg = f'Path escapes the library root: {path}'
        raise ValueError(msg)
    return resolved


def validate_author_name(author: str) -> None:
    """Require one portable folder component for an author name."""
    if (
        not author
        or author in {'.', '..'}
        or author != author.strip()
        or author.endswith('.')
        or _UNSAFE_AUTHOR_CHARACTERS.search(author)
        or is_windows_device_name(author)
    ):
        msg = f'Author must be a single portable directory name: {author!r}'
        raise ValueError(msg)
