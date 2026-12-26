"""Distribution checks protect both installation formats from missing assets."""

from __future__ import annotations

import sys
from io import BytesIO
from pathlib import Path
from tarfile import TarInfo
from tarfile import open as open_tar
from zipfile import ZipFile

import check_distribution as distribution
import pytest
from check_distribution import check_distribution

from boosty_downloader.infrastructure.library.sqlite_driver import dbapi2

VIEWER = 'boosty_downloader/viewer/static/app/'
TEMPLATES = 'boosty_downloader/infrastructure/html_generator/templates/'


def _members() -> set[str]:
    return {
        f'{VIEWER}index.html',
        f'{VIEWER}assets/InterVariable-fontHash.woff2',
        f'{VIEWER}assets/boosty-iconHash.svg',
        f'{VIEWER}assets/inter-license.txt',
        f'{VIEWER}assets/app.js',
        f'{VIEWER}assets/app.js.br',
        f'{VIEWER}assets/app.js.gz',
        f'{VIEWER}assets/app.css',
        f'{VIEWER}assets/app.css.br',
        f'{VIEWER}assets/app.css.gz',
        *(f'{TEMPLATES}{number}.html' for number in range(7)),
        f'{TEMPLATES}base.html',
        *(f'{VIEWER}assets/author.js{suffix}' for suffix in ('', '.br', '.gz')),
        *(f'{VIEWER}assets/author.css{suffix}' for suffix in ('', '.br', '.gz')),
    }


def _content(name: str) -> bytes:
    if name == f'{VIEWER}index.html':
        return b'<script src="/assets/app.js"></script><link href="/assets/app.css">'
    if name == f'{VIEWER}assets/app.js':
        return b'import("./author.js");const styles="assets/author.css"'
    return b'asset'


@pytest.fixture(autouse=True)
def source(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    project = tmp_path / 'project'
    for name in _members():
        target = project / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(_content(name))
    monkeypatch.setattr(distribution, 'PROJECT_ROOT', project)
    return project


def _archive(
    tmp_path: Path,
    extension: str,
    members: set[str],
    *,
    dependency: str = f'sqlean-py=={dbapi2.sqlite_version}',
) -> Path:
    path = tmp_path / f'package-1.0{extension}'
    files = {name: _content(name) for name in members}
    metadata = 'package-1.0.dist-info/METADATA' if extension == '.whl' else 'PKG-INFO'
    files[metadata] = f'Requires-Dist: {dependency}\n'.encode()
    if extension == '.whl':
        with ZipFile(path, 'w') as archive:
            for name, data in files.items():
                archive.writestr(name, data)
    else:
        with open_tar(path, 'w:gz') as archive:
            for name, data in files.items():
                info = TarInfo(f'package-1.0/{name}')
                info.size = len(data)
                archive.addfile(info, BytesIO(data))
    return path


@pytest.mark.parametrize('extension', ['.whl', '.tar.gz'])
def test_accepts_complete_runtime_assets(tmp_path: Path, extension: str):
    check_distribution(_archive(tmp_path, extension, _members()))


@pytest.mark.parametrize('extension', ['.whl', '.tar.gz'])
@pytest.mark.parametrize(
    'dependency', ['sqlalchemy', 'sqlean.py>=3.51.3', 'sqlean.py==3.50.4']
)
def test_requires_exact_sqlite_runtime(tmp_path: Path, extension: str, dependency: str):
    archive = _archive(tmp_path, extension, _members(), dependency=dependency)
    with pytest.raises(ValueError, match='missing exact SQLite dependency'):
        check_distribution(archive)


@pytest.mark.parametrize('extension', ['.whl', '.tar.gz'])
@pytest.mark.parametrize(
    'missing',
    [
        f'{VIEWER}index.html',
        f'{VIEWER}assets/InterVariable-fontHash.woff2',
        f'{VIEWER}assets/boosty-iconHash.svg',
        f'{VIEWER}assets/inter-license.txt',
        f'{VIEWER}assets/app.js.br',
        f'{VIEWER}assets/app.css.gz',
        f'{TEMPLATES}0.html',
        f'{TEMPLATES}base.html',
        f'{VIEWER}assets/app.js',
        f'{VIEWER}assets/app.css',
        f'{VIEWER}assets/author.js',
        f'{VIEWER}assets/author.css',
    ],
)
def test_rejects_missing_runtime_asset(tmp_path: Path, extension: str, missing: str):
    path = _archive(tmp_path, extension, _members() - {missing})
    with pytest.raises(ValueError, match='missing'):
        check_distribution(path)


@pytest.mark.parametrize('extension', ['.whl', '.tar.gz'])
@pytest.mark.parametrize('asset_extension', ['.js', '.css'])
def test_requires_script_and_style_assets(
    tmp_path: Path, extension: str, asset_extension: str
):
    members = {name for name in _members() if not name.endswith(asset_extension)}
    with pytest.raises(ValueError, match='no viewer'):
        check_distribution(_archive(tmp_path, extension, members))


@pytest.mark.parametrize('extension', ['.whl', '.tar.gz'])
@pytest.mark.parametrize('missing', ['app.js', 'author.js', 'author.css'])
def test_rejects_broken_references_even_in_incomplete_build(
    tmp_path: Path, source: Path, extension: str, missing: str
) -> None:
    name = f'{VIEWER}assets/{missing}'
    (source / name).unlink()
    archive = _archive(tmp_path, extension, _members() - {name})
    with pytest.raises(ValueError, match='missing'):
        check_distribution(archive)


@pytest.mark.parametrize('extension', ['.whl', '.tar.gz'])
def test_rejects_stale_bundle(tmp_path: Path, source: Path, extension: str) -> None:
    archive = _archive(tmp_path, extension, _members())
    (source / VIEWER / 'assets/app.js').write_bytes(b'changed build')
    with pytest.raises(ValueError, match='differs'):
        check_distribution(archive)


def test_rejects_unsupported_archive_type(tmp_path: Path):
    with pytest.raises(ValueError, match='Unsupported distribution'):
        check_distribution(tmp_path / 'package.zip')


@pytest.mark.parametrize('bad_source', [False, True])
def test_build_only_publishes_a_complete_verified_pair(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    *,
    bad_source: bool,
) -> None:
    directory = tmp_path / 'dist'
    directory.mkdir()
    old = directory / 'package-0.9.whl'
    old.write_bytes(b'older release')
    wheel = directory / 'package-1.0.whl'
    wheel.write_bytes(b'previous build')
    source = directory / 'package-1.0.tar.gz'
    calls: list[list[str]] = []

    def build(args: list[str], *, check: bool) -> None:
        assert check
        calls.append(args)
        if args == ['task', 'ui:build']:
            return
        assert args[:3] == ['uv', 'build', '--out-dir']
        output = Path(args[3])
        _archive(output, '.whl', _members())
        members = _members()
        if bad_source:
            members.remove(f'{VIEWER}index.html')
        _archive(output, '.tar.gz', members)

    monkeypatch.setattr('subprocess.run', build)
    monkeypatch.setattr(
        sys, 'argv', ['check_distribution', '--build', '--dist-dir', str(directory)]
    )
    if bad_source:
        with pytest.raises(SystemExit) as failed:
            distribution.main()
        assert failed.value.code == 2
        assert 'index.html' in capsys.readouterr().err
        assert wheel.read_bytes() == b'previous build'
        assert not source.exists()
    else:
        distribution.main()
        check_distribution(wheel)
        check_distribution(source)
    assert len(calls) == 2
    assert calls[0] == ['task', 'ui:build']
    assert old.read_bytes() == b'older release'
    assert not any(entry.is_dir() for entry in directory.iterdir())
