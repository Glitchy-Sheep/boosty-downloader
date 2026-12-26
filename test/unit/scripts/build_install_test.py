"""Local installation uses the complete package build and stops on build failure."""

from __future__ import annotations

import subprocess
from typing import TYPE_CHECKING

import build_install
import pytest

if TYPE_CHECKING:
    from pathlib import Path


def test_builds_runtime_assets_before_installing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    dist = tmp_path / 'dist'
    dist.mkdir()
    older = dist / 'boosty_downloader-0.9-py3-none-any.whl'
    older.write_bytes(b'old wheel')
    wheel = dist / 'boosty_downloader-1.0-py3-none-any.whl'
    calls: list[list[str]] = []

    def build(directory: Path) -> list[Path]:
        assert directory == dist
        calls.append(['build', str(directory)])
        wheel.write_bytes(b'wheel')
        return [wheel, dist / 'boosty_downloader-1.0.tar.gz']

    def run(args: list[str], *, check: bool) -> subprocess.CompletedProcess[str]:
        assert check
        assert wheel.is_file()
        calls.append(args)
        return subprocess.CompletedProcess(args, 0)

    monkeypatch.setattr(build_install, 'DIST_DIR', dist)
    monkeypatch.setattr(build_install, 'build_distributions', build)
    monkeypatch.setattr(build_install.subprocess, 'run', run)
    monkeypatch.setattr(build_install.shutil, 'which', lambda _name: '/test/pipx')

    build_install.main()

    assert calls == [
        ['build', str(dist)],
        ['/test/pipx', 'install', '--force', str(wheel)],
    ]
    assert older.read_bytes() == b'old wheel'


def test_does_not_install_after_build_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    calls: list[list[str]] = []

    def run(args: list[str], *, check: bool) -> subprocess.CompletedProcess[str]:
        assert check
        calls.append(args)
        raise subprocess.CalledProcessError(1, args)

    monkeypatch.setattr(build_install, 'DIST_DIR', tmp_path / 'dist')
    monkeypatch.setattr(build_install.subprocess, 'run', run)

    with pytest.raises(subprocess.CalledProcessError):
        build_install.main()

    assert calls == [['task', 'ui:build']]
