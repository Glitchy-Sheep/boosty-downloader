"""Only changes with known boundaries can narrow the PR checks."""

from __future__ import annotations

import subprocess
from pathlib import Path
from unittest.mock import Mock

import ci_scope
import pytest
import yaml

FULL = {'python', 'ui', 'browsers', 'build'}
WORKFLOWS = Path(__file__).parents[3] / '.github' / 'workflows'


@pytest.mark.parametrize(
    ('paths', 'expected'),
    [
        (
            [
                'CHANGELOG.md',
                'docs/development/03-ci.md',
                'viewer-ui/README.md',
                'test/ABOUT_TESTING.md',
                '.github/ISSUE_TEMPLATE/bug_report.md',
            ],
            set[str](),
        ),
        (['README.md', 'CHANGELOG.md'], {'build'}),
        (['test/unit/library/index_test.py'], {'python'}),
        (['scripts/weekly_report.py'], {'python'}),
        (
            ['scripts/api_preflight.py', 'test/unit/scripts/api_preflight_test.py'],
            {'python'},
        ),
        (
            [
                'boosty_downloader/cli/commands/download.py',
                'boosty_downloader/application/post_retry.py',
                'test/e2e/download_flow_test.py',
                'CHANGELOG.md',
            ],
            {'python', 'build'},
        ),
        (
            ['boosty_downloader/infrastructure/boosty_api/core/client.py'],
            {'python', 'build'},
        ),
        (
            ['boosty_downloader/infrastructure/file_downloader.py', 'README.md'],
            {'python', 'build'},
        ),
        (['viewer-ui/src/posts/card.test.tsx'], {'ui'}),
        (['viewer-ui/e2e/authors.spec.ts'], {'ui', 'browsers'}),
        (['viewer-ui/src/main.tsx', 'CHANGELOG.md'], {'ui', 'browsers', 'build'}),
        (['viewer-ui/package-lock.json'], {'ui', 'browsers', 'build'}),
        (['test/e2e/cli_dry_run_test.py', 'viewer-ui/src/main.tsx'], FULL),
        (['docs/api/boosty-api.yaml'], FULL),
        (['boosty_downloader/infrastructure/library/index.py'], FULL),
        (['boosty_downloader/viewer/server.py'], FULL),
        (['boosty_downloader/domain/post.py'], FULL),
        (['.github/workflows/ci.yaml'], FULL),
        (['pyproject.toml'], FULL),
        (['uv.lock'], FULL),
        (['unknown', 'docs/example.md'], FULL),
        (list[str](), FULL),
    ],
)
def test_selected_jobs_include_every_changed_area(paths: list[str], expected: set[str]):
    assert ci_scope.select_jobs(paths) == expected


def test_large_pr_keeps_shared_changes_beyond_the_first_300_files():
    files = [f'docs/{number}.md' for number in range(350)]
    assert ci_scope.select_jobs([*files, 'scripts/viewer_schema.py']) == FULL


def test_rename_checks_both_paths_and_preserves_embedded_newlines(
    monkeypatch: pytest.MonkeyPatch,
):
    diff = Mock(return_value=b'boosty_downloader/main.py\0docs/name\nwith spaces.md\0')
    monkeypatch.setattr(ci_scope.subprocess, 'check_output', diff)
    paths = ci_scope.changed_paths('a' * 40)
    assert '--no-renames' in diff.call_args.args[0]
    assert '-z' in diff.call_args.args[0]
    assert paths == ['boosty_downloader/main.py', 'docs/name\nwith spaces.md']
    assert ci_scope.select_jobs(paths) == FULL


def test_push_and_unavailable_base_both_run_every_job(monkeypatch: pytest.MonkeyPatch):
    diff = Mock()
    monkeypatch.setattr(ci_scope.subprocess, 'check_output', diff)
    assert ci_scope.select_jobs(ci_scope.changed_paths('')) == FULL
    diff.assert_not_called()
    for error in (subprocess.CalledProcessError(128, 'git diff'), FileNotFoundError()):
        diff.side_effect = error
        assert ci_scope.select_jobs(ci_scope.changed_paths('b' * 40)) == FULL


def test_labels_and_title_changes_only_refresh_the_changelog_gate():
    def triggers(name: str) -> dict[str, list[str]]:
        workflow = yaml.safe_load((WORKFLOWS / name).read_text(encoding='utf-8'))
        # YAML 1.1 treats an unquoted "on" as true.
        return (workflow.get('on') or workflow[True])['pull_request']

    ci = triggers('ci.yaml')
    changelog = triggers('changelog.yaml')
    assert set(changelog['branches']) == set(ci['branches'])
    assert set(ci['types']) == {'opened', 'synchronize', 'reopened'}
    assert set(changelog['types']) == {*ci['types'], 'edited', 'labeled', 'unlabeled'}
