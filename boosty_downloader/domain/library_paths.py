"""Names of the same resolved library path for storage and file access."""

import re
from pathlib import PurePath, PureWindowsPath
from typing import Final, NamedTuple

from boosty_downloader.domain.path_names import is_windows_device_name

_EXTENDED: Final = '\\\\?\\'


class LibraryPathNames(NamedTuple):
    """The portable drive spelling and the long-path spelling, when equivalent."""

    standard: str
    extended: str


def library_path_names(path: PurePath) -> LibraryPathNames:
    """Only alias absolute drive paths whose components mean the same in Win32."""
    name = str(path)
    if not isinstance(path, PureWindowsPath) or not path.is_absolute():
        return LibraryPathNames(name, name)
    drive = path.drive.removeprefix(_EXTENDED)
    if not re.fullmatch('[a-zA-Z]:', drive):
        return LibraryPathNames(name, name)
    # Extended paths preserve trailing spaces, dots and literal device names.
    if any(
        part.endswith((' ', '.')) or ':' in part or is_windows_device_name(part)
        for part in path.parts[1:]
    ):
        return LibraryPathNames(name, name)
    standard = name.removeprefix(_EXTENDED)
    return LibraryPathNames(standard, _EXTENDED + standard)
