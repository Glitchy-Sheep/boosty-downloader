"""Small, valid media for tests of sample records and disk layout."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import replace
from typing import TYPE_CHECKING

import pytest
from library_sample import assets, photo_png

if TYPE_CHECKING:
    from collections.abc import Iterator


@contextmanager
def compact_sample_media() -> Iterator[None]:
    """Keep the original aspect ratios, track durations and all attachment types."""
    shapes = tuple(
        replace(size, width=size.width // 50, height=size.height // 50)
        for size in assets._IMAGE_SHAPES
    )
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(assets, '_IMAGE_SHAPES', shapes)
        patch.setattr(photo_png, 'THUMBNAIL_WIDTH', 16)
        # The fallback WAV writer emits whole periods of 40 frames.
        patch.setattr(assets, '_SAMPLE_RATE', 80)
        yield
