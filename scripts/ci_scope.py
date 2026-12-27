"""Select CI jobs for the complete pull request against its target commit."""

from __future__ import annotations

import os
import subprocess
import sys
from typing import Final

PYTHON: Final = frozenset({'python'})
UI: Final = frozenset({'ui'})
BROWSERS: Final = frozenset({'browsers'})
BUILD: Final = frozenset({'build'})
ALL: Final = PYTHON | UI | BROWSERS | BUILD

_DOCUMENTS: Final = {
    'AGENTS.md',
    'CHANGELOG.md',
    'CLAUDE.md',
    'CONTRIBUTING.md',
    '.github/pull_request_template.md',
    'test/ABOUT_TESTING.md',
    'viewer-ui/README.md',
    'scripts/library_sample/fallback_assets/README.md',
    'scripts/viewer_media_assets/README.md',
}
_STANDALONE_SCRIPTS: Final = {
    'scripts/_integration_env.py',
    'scripts/api_preflight.py',
    'scripts/posts_example.py',
    'scripts/weekly_report.py',
}
_DOWNLOADER_DIRECTORIES: Final = (
    'boosty_downloader/infrastructure/boosty_api/',
    'boosty_downloader/infrastructure/external_videos_downloader/',
)
_DOWNLOADER_FILES: Final = {
    'boosty_downloader/cli/commands/check.py',
    'boosty_downloader/cli/commands/download.py',
    'boosty_downloader/cli/views/download_plan.py',
    'boosty_downloader/application/download_plan.py',
    'boosty_downloader/application/failure_streak.py',
    'boosty_downloader/application/post_retry.py',
    'boosty_downloader/application/use_cases/check_total_posts.py',
    'boosty_downloader/application/use_cases/download_all_posts.py',
    'boosty_downloader/application/use_cases/download_post_by_id.py',
    'boosty_downloader/application/use_cases/download_single_post.py',
    'boosty_downloader/application/use_cases/listing_walk.py',
    'boosty_downloader/application/use_cases/plan_download.py',
    'boosty_downloader/infrastructure/file_downloader.py',
}


def _viewer_jobs(path: str) -> frozenset[str]:
    if path.startswith('viewer-ui/e2e/'):
        return UI | BROWSERS
    if path.startswith('viewer-ui/src/') and path.endswith(('.test.ts', '.test.tsx')):
        return UI
    return UI | BROWSERS | BUILD


def _jobs_for(path: str) -> frozenset[str]:
    if path in _DOCUMENTS or (
        path.startswith(('docs/', '.github/ISSUE_TEMPLATE/')) and path.endswith('.md')
    ):
        return frozenset()
    if path in {'README.md', 'LICENSE'}:
        return BUILD
    if path.startswith('test/') or path in _STANDALONE_SCRIPTS:
        return PYTHON
    if path.startswith(_DOWNLOADER_DIRECTORIES) or path in _DOWNLOADER_FILES:
        return PYTHON | BUILD
    if path.startswith('viewer-ui/'):
        return _viewer_jobs(path)
    return ALL


def select_jobs(paths: list[str]) -> frozenset[str]:
    """Keep the full suite for empty, ambiguous or cross-cutting changes."""
    if not paths:
        return ALL
    return frozenset(job for path in paths for job in _jobs_for(path))


def changed_paths(base: str) -> list[str]:
    """Include both sides of renames and preserve unusual file names."""
    if not base:
        return []
    try:
        names = subprocess.check_output(
            ['git', 'diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--']
        )
    except (OSError, subprocess.CalledProcessError):
        print(
            '::warning::Cannot determine the PR diff. Running all jobs.',
            file=sys.stderr,
        )
        return []
    return [os.fsdecode(name) for name in names.split(b'\0') if name]


if __name__ == '__main__':
    selected = select_jobs(changed_paths(os.environ.get('BASE_SHA', '')))
    for job in sorted(ALL):
        print(f'{job}={str(job in selected).lower()}')
