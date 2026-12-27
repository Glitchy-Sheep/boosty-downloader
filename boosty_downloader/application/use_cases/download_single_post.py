"""Execute exact media work and finalize one complete stored post page."""

from __future__ import annotations

from asyncio import CancelledError, Semaphore, Task, create_task, gather, wait
from datetime import datetime, timezone
from functools import partial
from hashlib import sha256
from typing import TYPE_CHECKING

from boosty_downloader.application.blog_overview import MediaCounts
from boosty_downloader.application.exceptions.application_errors import (
    ApplicationCancelledError,
    ApplicationFailedDownloadError,
)
from boosty_downloader.application.filtering import (
    MEDIA_KIND_TO_FILTER,
    has_excluded_tag,
)
from boosty_downloader.application.mappers.post_mapper import map_post_dto_to_domain
from boosty_downloader.application.post_download_state import (
    PostDownloadState,
    PostRunProgress,
)
from boosty_downloader.application.post_link_tracker import PostPageLocation
from boosty_downloader.application.post_links import has_post_links
from boosty_downloader.application.post_pages import render_post_page
from boosty_downloader.application.post_preparation import PostPreparer
from boosty_downloader.application.preview_sync import ensure_post_previews
from boosty_downloader.application.thumbnail_sync import (
    ensure_image_thumbnail,
    ensure_saved_thumbnails,
)
from boosty_downloader.domain.download_failure import DownloadFailure
from boosty_downloader.domain.library import PostIdentity
from boosty_downloader.domain.post_data_chunks import (
    PostDataChunkAudio,
    PostDataChunkBoostyVideo,
    PostDataChunkExternalVideo,
    PostDataChunkFile,
    PostDataChunkImage,
)
from boosty_downloader.domain.stored_post import MediaKind, MediaStatus
from boosty_downloader.infrastructure.file_downloader import is_expired_link_error
from boosty_downloader.infrastructure.html_generator import PAGE_TEMPLATE_VERSION
from boosty_downloader.infrastructure.human_readable_filesize import human_readable_size
from boosty_downloader.infrastructure.library.page_links import SavedPageLinkResolver
from boosty_downloader.infrastructure.post_media_downloader import (
    MediaDownloadError,
    PostMediaDownloader,
)

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path
    from uuid import UUID

    from boosty_downloader.application.download_context import DownloadContext
    from boosty_downloader.application.mappers.live_post import (
        DownloadableMediaChunk,
        LiveMedia,
    )
    from boosty_downloader.domain.stored_post import StoredPost
    from boosty_downloader.infrastructure.boosty_api.models.post.post import PostDTO
    from boosty_downloader.infrastructure.media_publication import PublishedFile
    from boosty_downloader.infrastructure.media_transfer import ReserveMediaPath
    from boosty_downloader.infrastructure.post_media_downloader import (
        MediaProgress,
        ProgressCallback,
    )

MEDIA_CONCURRENCY = 4


async def _stop_tasks(tasks: list[Task[None]]) -> None:
    for task in tasks:
        task.cancel()
    pending = set(tasks)
    while pending:
        try:
            _, pending = await wait(pending)
        except CancelledError:  # noqa: PERF203 - every cancellation must wait for workers
            continue
    for task in tasks:
        if not task.cancelled():
            task.exception()


class DownloadSinglePostUseCase:
    """Run one reconciled attempt; the retrier finalizes its page once."""

    def __init__(
        self,
        destination: Path,
        post_dto: PostDTO,
        download_context: DownloadContext,
        *,
        run_progress: PostRunProgress | None = None,
    ) -> None:
        self.destination = destination
        self.context = download_context
        self.update_post(post_dto)
        self.run_progress = run_progress or PostRunProgress()
        self._state: PostDownloadState | None = None
        self._needs_render = False
        self._unchanged = False
        self._links_deferred = False
        self._media = PostMediaDownloader(
            http=self.context.downloader_session,
            external_videos=self.context.external_videos_downloader,
        )

    def update_post(self, post: PostDTO) -> None:
        """Use the latest access and tags without discarding the saved body."""
        self.post_dto = post
        self._excluded = has_excluded_tag(
            (tag.title for tag in post.tags or ()), self.context.excluded_tags
        )

    async def execute(self) -> None:
        """Persist preparation, then fetch only selected missing piece identities."""
        if self._excluded:
            return
        if not self.post_dto.has_access:
            raise ApplicationFailedDownloadError(
                self.post_dto.id,
                self.post_dto.id,
                'Post access was lost',
                failure=DownloadFailure.unavailable,
            )
        self._needs_render = False
        preparer = PostPreparer(
            self.context.library_root,
            self.context.post_locations,
            self.context.author_name,
            self.context.preferred_video_quality,
            restore_missing=self.context.restore_missing,
        )
        prepared = preparer.prepare(
            self.post_dto,
            self.context.filters,
            datetime.now(timezone.utc),
            deferred_media_ids=self.run_progress.deferred_media_ids,
        )
        self.context.post_locations.reserve(prepared.live.post, prepared.folder)
        self.destination = self.context.library_root / prepared.folder
        state = PostDownloadState(
            self.context.library_root,
            self.context.post_store,
            prepared,
            self.run_progress,
        )
        self._state = state
        self._record_deleted_media(state.record)
        self._warn_incomplete()
        self._unchanged = not prepared.needs_update
        if prepared.needs_update:
            state.save_initial()
            self._needs_render = True
        await ensure_post_previews(self.context, state, prepared)
        await ensure_saved_thumbnails(self.context, state, prepared)
        post_task = self.context.progress_reporter.create_task(
            f'[bold]POST: {self.post_dto.title}[/bold]',
            total=len(prepared.reconciliation.download_ids),
            indent_level=1,
        )
        try:
            await self._download_selected(
                state,
                prepared.live.media,
                prepared.reconciliation.download_ids,
                post_task,
            )
        finally:
            self.context.progress_reporter.complete_task(post_task)

    def finalize(self) -> None:
        """Render current complete state after the terminal attempt outcome."""
        state = self._state
        if state is None or self._excluded:
            return
        if not self.post_dto.has_access and state.had_page:
            return
        if self._needs_render:
            self._publish_page(state)
            return
        if self._unchanged and has_post_links(state.record):
            self.context.page_links.defer_render(_page_location(state))
            self._links_deferred = True

    def _publish_page(self, state: PostDownloadState) -> None:
        record = state.record
        result = render_post_page(
            record,
            root=self.context.library_root,
            folder=state.folder,
            link_resolver=SavedPageLinkResolver(
                self.context.library_root, self.context.post_store.find_post
            ),
        )
        if record.sync.page_template != PAGE_TEMPLATE_VERSION:
            state.mark_rendered(PAGE_TEMPLATE_VERSION)
        self.context.page_links.record_render(
            _page_location(state),
            result.unresolved,
        )
        if result.written:
            self._unchanged = False
        self._needs_render = False

    def record_success(self) -> None:
        """Count a post only after its terminal page outcome succeeded."""
        if self._excluded:
            self.context.run_statistics.posts_without_content += 1
            self.context.progress_reporter.info(
                f'Skip post (excluded tag): {self.post_dto.title}'
            )
        elif self._unchanged:
            self._record_cached_post()
        else:
            self.context.run_statistics.posts_downloaded += 1
            self.context.progress_reporter.success('Finished: ' + self.destination.name)

    def _record_cached_post(self) -> None:
        if self._links_deferred:
            self.context.run_statistics.record_pending_post(
                PostIdentity(self.context.author_name, self.post_dto.id)
            )
            message = 'Reusing saved content: '
        else:
            self.context.run_statistics.posts_cached += 1
            message = 'SKIP (unchanged): '
        self.context.progress_reporter.notice(message + self.destination.name)

    def _record_deleted_media(self, record: StoredPost) -> None:
        """Replace this post's contribution when a retry observes changed state."""
        count = sum(
            entry.status is MediaStatus.deleted and entry.removed_at is None
            for entry in record.media.values()
        )
        previous = self.run_progress.deleted_media_count
        self.context.run_statistics.media_deleted += count - previous
        self.run_progress.deleted_media_count = count

    def _warn_incomplete(self) -> None:
        mapped = map_post_dto_to_domain(
            self.post_dto, preferred_video_quality=self.context.preferred_video_quality
        )
        if mapped.incomplete_content_types:
            self.context.progress_reporter.warn(
                'Post has unfinished uploads (will retry next run): '
                + self.destination.name
            )
        for title in mapped.stream_only_videos:
            self.context.progress_reporter.warn(
                'Skip video (streams are not supported yet): '
                + (title.strip() or 'video')
            )

    async def _download_selected(
        self,
        state: PostDownloadState,
        media: dict[str, LiveMedia],
        ids: list[str],
        post_task: UUID,
    ) -> None:
        semaphore = Semaphore(MEDIA_CONCURRENCY)

        async def one(media_id: str) -> None:
            async with semaphore:
                await self._download_one(state, media_id, media[media_id])
            self.context.progress_reporter.update_task(post_task, advance=1)

        tasks = [create_task(one(media_id)) for media_id in ids]
        try:
            results = await gather(*tasks, return_exceptions=True)
        except CancelledError as error:
            await _stop_tasks(tasks)
            raise ApplicationCancelledError(self.post_dto.id) from error
        failures: list[ApplicationFailedDownloadError] = []
        for result in results:
            if isinstance(result, (CancelledError, ApplicationCancelledError)):
                raise ApplicationCancelledError(self.post_dto.id) from result
            if isinstance(result, ApplicationFailedDownloadError):
                failures.append(result)
            elif isinstance(result, BaseException):
                raise result
        failures.extend(self._deferred_errors(state, ids))
        if failures:
            raise _retry_failure(failures)

    async def _download_one(
        self, state: PostDownloadState, media_id: str, media: LiveMedia
    ) -> None:
        chunk = media.download
        if chunk is None:
            return
        task_id = self.context.progress_reporter.create_task(
            _media_label(chunk), total=media.expected_size, indent_level=2
        )

        def on_progress(progress: MediaProgress) -> None:
            self.context.progress_reporter.update_task(
                task_id,
                advance=progress.delta_bytes,
                total=progress.total_bytes,
                description=f'{_media_label(chunk)} [{human_readable_size(progress.downloaded_bytes)} / {human_readable_size(progress.total_bytes)}]',
            )

        try:
            result = await self._fetch(
                chunk, on_progress, partial(state.reserve, media_id)
            )
        except CancelledError as error:
            raise ApplicationCancelledError(self.post_dto.id) from error
        except MediaDownloadError as error:
            # Extractors can include the signed link in their error text.
            resource = error.resource_url.partition('?')[0].partition('#')[0]
            message = error.message.replace(error.resource_url, resource)
            state.fail(media_id, message, failure=error.failure)
            log_resource = resource
            if media.kind is MediaKind.external_video:
                # External videos can differ only in a private URL query.
                token = sha256(media_id.encode()).hexdigest()[:16]
                log_resource = f'{resource} ({token})'
            await self._log_media_failure(log_resource, message)
            raise ApplicationFailedDownloadError(
                self.post_dto.id,
                resource,
                f"Couldn't download resource: {message}",
                failure=error.failure,
            ) from error
        else:
            if state.complete(media_id, result):
                self.context.run_statistics.add_media(
                    _media_counts(media.kind), result.size
                )
            await ensure_image_thumbnail(self.context, state, media_id, media)
        finally:
            self.context.progress_reporter.complete_task(task_id)

    async def _log_media_failure(self, resource: str, message: str) -> None:
        try:
            await self.context.failed_logger.add_error(
                f'https://boosty.to/{self.context.author_name}/posts/{self.post_dto.id} - {resource}',
                message,
            )
        except OSError as log_error:
            self.context.progress_reporter.warn(
                f'Could not write failure log: {log_error}'
            )

    async def _fetch(
        self,
        chunk: DownloadableMediaChunk,
        progress: ProgressCallback,
        reserve: ReserveMediaPath,
    ) -> PublishedFile:
        match chunk:
            case PostDataChunkImage():
                return await self._media.download_image(
                    chunk, progress, reserve=reserve
                )
            case PostDataChunkFile():
                return await self._media.download_file(chunk, progress, reserve=reserve)
            case PostDataChunkAudio():
                return await self._media.download_audio(
                    chunk, progress, reserve=reserve
                )
            case PostDataChunkBoostyVideo():
                return await self._media.download_boosty_video(
                    chunk, progress, reserve=reserve
                )
            case PostDataChunkExternalVideo():
                return await self._media.download_external_video(
                    chunk, progress, reserve=reserve
                )

    def _deferred_errors(
        self, state: PostDownloadState, attempted: list[str]
    ) -> Iterator[ApplicationFailedDownloadError]:
        """Report earlier failures even when a peer succeeds on retry."""
        deferred = self.run_progress.deferred_media_ids.difference(attempted)
        if not deferred:
            return
        for media_id, entry in state.record.media.items():
            if (
                media_id in deferred
                and entry.removed_at is None
                and entry.status in (MediaStatus.failed, MediaStatus.unavailable)
                and MEDIA_KIND_TO_FILTER[entry.kind] in self.context.filters
            ):
                yield ApplicationFailedDownloadError(
                    self.post_dto.id,
                    media_id,
                    entry.error or 'Media transfer failed',
                    failure=DownloadFailure.blocked
                    if entry.status is MediaStatus.failed
                    else DownloadFailure.unavailable,
                )


def _page_location(state: PostDownloadState) -> PostPageLocation:
    post = state.record.post
    return PostPageLocation(PostIdentity(post.author, post.id), state.folder)


def _retry_failure(
    failures: list[ApplicationFailedDownloadError],
) -> ApplicationFailedDownloadError:
    transient = [e for e in failures if e.failure is DownloadFailure.transient]
    if transient:
        return next((e for e in transient if is_expired_link_error(e)), transient[0])
    return next(
        (e for e in failures if e.failure is DownloadFailure.blocked), failures[0]
    )


def _media_label(chunk: DownloadableMediaChunk) -> str:
    match chunk:
        case PostDataChunkImage():
            return 'Image'
        case PostDataChunkFile():
            return f'File: {chunk.filename}'
        case PostDataChunkAudio():
            return f'Audio: {chunk.title}'
        case PostDataChunkBoostyVideo():
            return f'Boosty video: {chunk.title}'
        case PostDataChunkExternalVideo():
            return f'External video: {chunk.url}'


def _media_counts(kind: MediaKind) -> MediaCounts:
    match kind:
        case MediaKind.image:
            return MediaCounts(images=1)
        case MediaKind.file:
            return MediaCounts(files=1)
        case MediaKind.audio:
            return MediaCounts(audio=1)
        case MediaKind.boosty_video:
            return MediaCounts(boosty_videos=1)
        case MediaKind.external_video:
            return MediaCounts(external_videos=1)
