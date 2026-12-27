"""How a failed transfer affects the current sync."""

from enum import Enum, auto


class DownloadFailure(Enum):
    """Distinguish a temporary interruption from a local problem or a gone source."""

    transient = auto()
    blocked = auto()
    unavailable = auto()
