"""Build wheel and install it locally for testing."""

from __future__ import annotations

import io
import shutil
import subprocess
import sys
from pathlib import Path

from check_distribution import build_distributions
from rich.console import Console

DIST_DIR = Path('dist')

console = Console(force_terminal=True)


def main() -> None:
    """Install only the wheel produced and verified by this build."""
    console.print()
    console.print('  :package: [bold]boosty-downloader[/]')
    console.print()

    console.print('  [dim]1.[/] Building wheel...')
    archives = build_distributions(DIST_DIR)
    (wheel,) = [path for path in archives if path.suffix == '.whl']

    console.print(f'     [green]{wheel.name}[/]')

    # pipx puts the wheel into its own isolated env with the CLI on PATH -
    # the same end-user layout on macOS / Linux / Windows. A bare
    # `pip install --user` breaks on Homebrew/system pythons (PEP 668).
    pipx = shutil.which('pipx')
    if pipx is None:
        console.print(
            '  [red bold]Error:[/] pipx is required to install the wheel globally.'
        )
        console.print(
            '  Install it: [cyan]brew install pipx[/] (macOS) / '
            '[cyan]scoop install pipx[/] (Windows) / '
            '[cyan]python3 -m pip install --user pipx[/]'
        )
        sys.exit(1)

    console.print('  [dim]2.[/] Installing globally via [cyan]pipx[/]...')
    subprocess.run(
        [pipx, 'install', '--force', str(wheel)],
        check=True,
    )

    console.print()
    console.print(
        f'  :white_check_mark: [green bold]Installed {wheel.name} globally[/]'
    )
    console.print()
    console.print('  [dim]Test it:[/]')
    console.print('  [cyan]boosty-downloader --help[/]')
    console.print()


if __name__ == '__main__':
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
    main()
