"""How a failed transfer affects the current sync."""

from enum import Enum, auto


class DownloadFailure(Enum):
    """Distinguish transient failures, transfers deferred to the next sync and gone sources."""

    transient = auto()
    blocked = auto()
    unavailable = auto()
