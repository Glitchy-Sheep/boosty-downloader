"""
Ports of the application layer: what the use cases need from the outside.

Ports describe dependencies without selecting their implementations. Conformance is checked where the app is put together. Shared argument and result types live in domain.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Protocol, TypeAlias

if TYPE_CHECKING:
    from collections.abc import Collection, Iterator
    from datetime import datetime
    from uuid import UUID

    from boosty_downloader.domain.content_types import DownloadContentTypeFilter
    from boosty_downloader.domain.library import (
        LocatedPost,
        SavedPost,
    )
    from boosty_downloader.domain.stored_post import (
        AuthorInfo,
        LockedPost,
        PostMetadata,
        StoredPost,
    )


class ProgressReporter(Protocol):
    """Progress bars and messages of a run, as the use cases see them."""

    def create_task(
        self, name: str, total: int | None = None, indent_level: int = 0
    ) -> UUID: ...

    def update_task(
        self,
        task_uuid: UUID,
        advance: int = 1,
        total: int | None = None,
        description: str | None = None,
    ) -> None: ...

    def complete_task(self, task_uuid: UUID) -> None: ...

    def info(self, message: str) -> None: ...

    def success(self, message: str) -> None: ...

    def warn(self, message: str) -> None: ...

    def error(self, message: str) -> None: ...

    def notice(self, message: str) -> None: ...


class PostCache(Protocol):
    """Which parts of a post an earlier run already saved."""

    def has_post(self, post_uuid: str) -> bool: ...

    def get_post_missing_parts(
        self,
        post_uuid: str,
        updated_at: datetime,
        required: list[DownloadContentTypeFilter],
    ) -> list[DownloadContentTypeFilter]: ...

    def cache_post(
        self,
        post_uuid: str,
        updated_at: datetime,
        was_downloaded: list[DownloadContentTypeFilter],
    ) -> None: ...

    def commit(self) -> None: ...


class FailureLog(Protocol):
    """Where failed downloads are recorded for the user to act on later."""

    async def add_error(self, error_id: str, message: str) -> None: ...


class CacheStorage(Protocol):
    """The cache of one creator as it sits on disk, without opening it."""

    def exists(self) -> bool: ...

    def remove(self) -> None: ...


class PostLocator(Protocol):
    """Read canonical locations and choose portable library-relative folders."""

    def find_post(self, author: str, post_id: str) -> LocatedPost | None:
        """
        Find a post's existing folder and record without persistent writes.

        Return None when the folder is absent, or LocatedPost with no record when only the folder survives. Corrupt records raise an error.
        """
        ...

    def choose_post_folder(
        self, post: PostMetadata, *, reserved_folders: Collection[str] = ()
    ) -> str:
        """Choose a free folder, excluding caller reservations, without writes."""
        ...


class PostStore(PostLocator, Protocol):
    """
    Persistent post records for one library root, keyed by author and full post ID.

    Folders are portable POSIX paths relative to the library root. Saved inputs and returned records are independent snapshots, including nested mutable values.
    """

    def save_post(self, folder: str, record: StoredPost) -> None:
        """
        Atomically save the full record without changing current access.

        The folder must be valid for the record under the adapter's layout, normally obtained through lookup or choice. An existing post keeps its folder and marks. Failed folder-identity checks leave both posts unchanged.

        Raises:
            ValueError: The folder is invalid, belongs to another post or would move this post.

        """
        ...

    def load_author(self, author: str) -> AuthorInfo | None:
        """
        Load an independent author snapshot without persistent writes.

        Return None when no author record exists. Unreadable records raise an error.
        """
        ...

    def save_author(self, author: AuthorInfo) -> None:
        """Save one author's information, preserving all other authors."""
        ...

    def load_locked_post(self, author: str, post_id: str) -> LockedPost | None:
        """
        Read an independent access observation without changing the library.

        Return None for an unknown post.
        Invalid or unreadable records raise their error.
        """
        ...

    def save_locked_post(self, post: LockedPost) -> None:
        """
        Record current lack of access while retaining any saved content and marks.

        No post folder is created. A saved record, its folder and media remain unchanged.
        """
        ...

    def clear_locked_post(self, author: str, post_id: str) -> None:
        """
        Clear recorded lack of access after the live post confirms access.

        Preserve saved content and marks. An absent locked observation is a no-op.
        """
        ...


class StoredPostCollection(Protocol):
    """Enumerate and save canonical records independently of the browsing index."""

    def iter_saved_posts(self, author: str | None = None) -> Iterator[SavedPost]:
        """Read fresh independent records for one author or the entire library."""
        ...

    def find_post(self, author: str, post_id: str) -> LocatedPost | None:
        """Read a fresh canonical record by full identity, or None if absent."""
        ...

    def save_post(self, folder: str, record: StoredPost) -> None:
        """Atomically save a record in its confirmed folder, preserving other files."""
        ...


MediaUrl: TypeAlias = Callable[[str], str]
LinkUrl: TypeAlias = Callable[[str], str]


class LinkResolver(Protocol):
    """Locate an eligible saved target by author and full post identity."""

    def post_folder(self, author: str, post_id: str) -> str | None:
        """Return its portable library-relative folder, or None if unavailable."""
        ...
