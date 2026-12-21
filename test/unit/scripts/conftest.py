"""Full-resolution media for read-only asset and transfer checks."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from library_sample import generator
from library_sample.asset_models import AssetBackend, AssetCatalog
from library_sample.assets import create_assets
from library_sample.models import SampleConfig

if TYPE_CHECKING:
    from pathlib import Path


@pytest.fixture(scope='session')
def full_sample(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, AssetCatalog]:
    """Keep the original catalog and its library together for read-only checks."""
    root = tmp_path_factory.mktemp('full-sample') / 'library'
    catalogs: list[AssetCatalog] = []

    def capture_assets(
        directory: Path, *, seed: int, backend: AssetBackend
    ) -> AssetCatalog:
        catalog = create_assets(directory, seed=seed, backend=backend)
        catalogs.append(catalog)
        return catalog

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(generator, 'create_assets', capture_assets)
        generator.prepare_sample(
            root, SampleConfig(posts=24), backend=AssetBackend.fallback
        )
    (catalog,) = catalogs
    return root, catalog
