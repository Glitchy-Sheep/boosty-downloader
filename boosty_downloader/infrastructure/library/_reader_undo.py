"""Short-lived, author-bound selections for one library reader."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, replace
from secrets import token_urlsafe
from threading import Lock
from time import monotonic
from typing import TYPE_CHECKING, Final

from boosty_downloader.domain.library_errors import LibraryMarkConflictError
from boosty_downloader.domain.library_mutations import SeenSelectionResult

if TYPE_CHECKING:
    from collections.abc import Generator
    from datetime import datetime

    from boosty_downloader.domain.library_marks import PostMarks
    from boosty_downloader.infrastructure.library.index_sources import PostSource

_UNDO_SECONDS: Final = 60


@dataclass(frozen=True, slots=True)
class SeenChange:
    """Only the seen mark belongs to the selection, independent of other edits."""

    previous: datetime | None
    written: datetime | None
    revision: int


@dataclass(frozen=True, slots=True)
class UndoSelection:
    """The latest changed posts of one author, independent of client input."""

    token: str
    expires_at: float
    changes: dict[str, SeenChange]

    def restore(self, source: PostSource) -> PostMarks:
        """Restore the prior timestamp only if the canonical mark is still ours."""
        change = self.changes.get(source.post.overview.post.id)
        if (
            change is None
            or change.revision != source.seen_revision
            or source.marks.seen_at != change.written
        ):
            return source.marks
        return replace(source.marks, seen_at=change.previous)


class SelectionHistory:
    """Keep one nonempty selection per author under the author's mutation lock."""

    def __init__(self) -> None:
        self._active: dict[str, UndoSelection] = {}
        self._lock = Lock()

    def discard(self, author: str) -> None:
        """Invalidate the last token at the first durable change of a new selection."""
        with self._lock:
            self._active.pop(author, None)

    def remember(
        self, author: str, changes: dict[str, SeenChange]
    ) -> SeenSelectionResult:
        """Start the undo window when the original operation has finished."""
        if not changes:
            return SeenSelectionResult(0, None)
        token = token_urlsafe()
        with self._lock:
            self._expire()
            self._active[author] = UndoSelection(
                token, monotonic() + _UNDO_SECONDS, changes
            )
        return SeenSelectionResult(len(changes), token)

    @contextmanager
    def restoring(self, author: str, token: str) -> Generator[UndoSelection]:
        """Consume the token only on success so a failed projection can be retried."""
        with self._lock:
            self._expire()
            selection = self._active.get(author)
        if selection is None or selection.token != token:
            message = 'No active selection matches this undo request'
            raise LibraryMarkConflictError(message)
        yield selection
        self.discard(author)

    def _expire(self) -> None:
        now = monotonic()
        self._active = {
            author: entry
            for author, entry in self._active.items()
            if entry.expires_at > now
        }
