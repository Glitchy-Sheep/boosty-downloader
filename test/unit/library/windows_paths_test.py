"""Windows path aliases must not conflate distinct libraries."""

import sys
from pathlib import Path, PurePosixPath, PureWindowsPath

import pytest

from boosty_downloader.domain.library_paths import library_path_names
from boosty_downloader.infrastructure.library.sqlite_driver import database_uri


@pytest.mark.parametrize('drive', ['C', 'e'])
def test_local_drive_has_one_key_and_one_extended_path(drive: str) -> None:
    plain = rf'{drive}:\Медиа 🎬\author #1'
    extended = '\\\\?\\' + plain
    for path in (plain, extended):
        names = library_path_names(PureWindowsPath(path))
        assert names.standard == plain
        assert names.extended == extended


@pytest.mark.parametrize(
    'name',
    [
        r'C:relative',
        r'\rooted',
        r'\\server\share\posts',
        r'\\?\UNC\server\share\posts',
        r'\\.\C:\posts',
        r'\\?\Volume{abcdefgh}\posts',
        r'\\?\C:\folder.\posts',
        r'\\?\C:\folder \posts',
        r'\\?\C:\NUL\posts',
        r'C:\A\..\B',
        r'C:\posts:stream',
    ],
)
def test_special_paths_have_no_implicit_alias(name: str) -> None:
    path = PureWindowsPath(name)
    names = library_path_names(path)
    assert names.standard == names.extended == str(path)


def test_posix_names_with_backslashes_are_literal() -> None:
    path = PurePosixPath(r'/media/\\?\C:\posts')
    names = library_path_names(path)
    assert names.standard == names.extended == str(path)


@pytest.mark.skipif(sys.platform != 'win32', reason='Windows drive URI')
def test_sqlite_uri_keeps_extended_prefix_and_escapes_uri_delimiters() -> None:
    path = Path(r'\\?\E:\A #1\100%\index.db')
    assert database_uri(path) == 'file:%5C%5C%3F%5CE:%5CA%20%231%5C100%25%5Cindex.db'
