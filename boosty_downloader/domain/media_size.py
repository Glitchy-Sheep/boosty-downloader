"""Size checks for new primary media and interrupted transfers."""


def expected_transfer_size(reported: int | None) -> int | None:
    """Only a positive byte count can describe an expected transfer."""
    return reported if reported is not None and reported > 0 else None


def matches_media_size(size: int, expected_size: int | None) -> bool:
    """Require nonempty output and match any supplied byte count exactly."""
    return size > 0 and (expected_size is None or size == expected_size)
