"""Verify the SQLite dependency and offline assets in built distributions."""

from __future__ import annotations

import argparse
import re
import subprocess
from email.parser import BytesHeaderParser
from fnmatch import fnmatchcase
from pathlib import Path, PurePosixPath
from tarfile import open as open_tar
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from packaging.requirements import Requirement

from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2

PACKAGE = 'boosty_downloader/'
VIEWER = f'{PACKAGE}viewer/static/app/'
TEMPLATES = f'{PACKAGE}infrastructure/html_generator/templates/'
PROJECT_ROOT = Path(__file__).resolve().parents[1]
# Vite emits absolute HTML URLs, asset chunks and relative dynamic imports.
_ASSET_REFERENCE = re.compile(
    rb"""["'(](?:/?assets/|\./)([\w.-]+\.(?:js|css|svg|woff2))["')]"""
)
COMPRESSED_SUFFIXES = ('.br', '.gz')


def check_distribution(path: Path) -> None:
    """Reject a wheel or source distribution missing required runtime assets."""
    runtime = _runtime_files(path)
    _check_sqlite_pin(runtime, path)
    names = set(runtime)
    _require(names, f'{VIEWER}index.html', path)
    _require(names, f'{TEMPLATES}base.html', path)
    _check_viewer_assets(names, path)
    for name in sorted(_built_files()):
        _require(names, name, path)
        if runtime[name] != (PROJECT_ROOT / name).read_bytes():
            message = f'{path}: {name} differs from the current build'
            raise ValueError(message)
    for name, data in runtime.items():
        if name.startswith(VIEWER) and name.endswith(('.html', '.js', '.css')):
            for reference in _ASSET_REFERENCE.findall(data):
                _require(names, f'{VIEWER}assets/{reference.decode("ascii")}', path)


def _check_sqlite_pin(runtime: dict[str, bytes], path: Path) -> None:
    metadata = next(
        (
            data
            for name, data in runtime.items()
            if name == 'PKG-INFO' or name.endswith('.dist-info/METADATA')
        ),
        b'',
    )
    headers = BytesHeaderParser().parsebytes(metadata)
    dependencies = {
        Requirement(value) for value in headers.get_all('Requires-Dist', [])
    }
    expected = Requirement(f'sqlean.py=={dbapi2.sqlite_version}')
    if expected not in dependencies:
        message = f'{path}: missing exact SQLite dependency {expected}'
        raise ValueError(message)


def _built_files() -> set[str]:
    result: set[str] = set()
    for folder, pattern in ((VIEWER, '*'), (TEMPLATES, '*.html')):
        for source in (PROJECT_ROOT / folder).rglob(pattern):
            if source.is_file() and not source.name.startswith('.'):
                result.add(source.relative_to(PROJECT_ROOT).as_posix())
    if not {f'{VIEWER}index.html', f'{TEMPLATES}base.html'} <= result:
        message = 'Runtime assets are missing. Run task ui:build in the source tree.'
        raise ValueError(message)
    return result


def _check_viewer_assets(names: set[str], path: Path) -> None:
    _require(names, f'{VIEWER}assets/inter-license.txt', path)
    for asset in ('InterVariable-*.woff2', 'boosty-*.svg'):
        pattern = f'{VIEWER}assets/{asset}'
        if not any(fnmatchcase(name, pattern) for name in names):
            message = f'{path}: missing {pattern}'
            raise ValueError(message)
    for extension in ('.js', '.css'):
        assets = {
            name
            for name in names
            if name.startswith(VIEWER) and name.endswith(extension)
        }
        if not assets:
            message = f'{path}: no viewer {extension} assets in the distribution'
            raise ValueError(message)
        for asset in assets:
            for suffix in COMPRESSED_SUFFIXES:
                _require(names, asset + suffix, path)


def _runtime_files(path: Path) -> dict[str, bytes]:
    if path.suffix == '.whl':
        with ZipFile(path) as archive:
            return {
                item.filename: archive.read(item)
                for item in archive.infolist()
                if not item.is_dir()
                and (
                    item.filename.startswith((TEMPLATES, VIEWER))
                    or item.filename.endswith('.dist-info/METADATA')
                )
            }
    if path.name.endswith('.tar.gz'):
        return _source_files(path)
    message = f'Unsupported distribution: {path}'
    raise ValueError(message)


def _source_files(path: Path) -> dict[str, bytes]:
    result: dict[str, bytes] = {}
    with open_tar(path, 'r:gz') as archive:
        for item in archive:
            name = PurePosixPath(*PurePosixPath(item.name).parts[1:]).as_posix()
            if item.isfile() and (
                name == 'PKG-INFO' or name.startswith((TEMPLATES, VIEWER))
            ):
                source = archive.extractfile(item)
                if source is not None:
                    with source:
                        result[name] = source.read()
    return result


def _require(names: set[str], name: str, archive: Path) -> None:
    if name not in names:
        message = f'{archive}: missing {name}'
        raise ValueError(message)


def _verify_directory(directory: Path) -> list[Path]:
    wheels = sorted(directory.glob('*.whl'))
    sources = sorted(directory.glob('*.tar.gz'))
    if not wheels or not sources:
        message = f'Expected a wheel and a source distribution in {directory}'
        raise ValueError(message)
    archives = [*wheels, *sources]
    for archive in archives:
        check_distribution(archive)
    return archives


def build_distributions(directory: Path) -> list[Path]:
    """Build the viewer and verify both new archives before replacing any packages."""
    subprocess.run(['task', 'ui:build'], check=True)
    directory.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=directory) as staging:
        subprocess.run(['uv', 'build', '--out-dir', staging], check=True)
        archives = _verify_directory(Path(staging))
        return [archive.replace(directory / archive.name) for archive in archives]


def main() -> None:
    """Verify a fresh build or all archives in an existing output directory."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist-dir', type=Path, default=Path('dist'))
    parser.add_argument(
        '--build', action='store_true', help='Build and verify only new archives.'
    )
    args = parser.parse_args()
    try:
        archives = (
            build_distributions(args.dist_dir)
            if args.build
            else _verify_directory(args.dist_dir)
        )
    except ValueError as error:
        parser.error(str(error))
    for archive in archives:
        print(
            f'SQLite {dbapi2.sqlite_version} dependency and runtime assets verified: {archive}'
        )


if __name__ == '__main__':
    main()
