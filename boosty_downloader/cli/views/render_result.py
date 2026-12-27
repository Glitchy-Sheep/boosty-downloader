"""Readable outcomes for rebuilding saved post pages."""

from __future__ import annotations

from typing import TYPE_CHECKING

from rich.markup import escape

from boosty_downloader.cli.views.text import plural
from boosty_downloader.domain.library_paths import library_path_names

if TYPE_CHECKING:
    from pathlib import Path


def render_pages_result(*, pages: int, root: Path) -> str:
    """Show how many complete pages were rebuilt in the selected library."""
    location = escape(library_path_names(root).standard)
    return f'Rendered {plural(pages, "page")}. Library: [bold]{location}[/bold]'


def render_pages_failure(*, root: Path, reason: str) -> str:
    """Keep library paths and record errors literal in diagnostic output."""
    location = escape(library_path_names(root).standard)
    return (
        f'Cannot render saved pages in {location}: {escape(reason)}. '
        'Check the saved records and library folder permissions.'
    )
