import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'

import { MediaFiltersBar } from '@/features/filters'
import { AudioList } from '@/features/media/audio-list'
import { FileList } from '@/features/media/file-list'
import { MediaGrid, type MediaGridHandle } from '@/features/media/media-grid'
import { MediaViewer } from '@/features/media/media-viewer'
import {
  canCloseMediaViewerWithBack,
  closeMediaViewerState,
  mediaViewerScope,
  openMediaViewerState,
  stepMediaViewerState,
} from '@/features/media/media-viewer-history'
import { usePlayerStore } from '@/features/player'
import { mediaQuery } from '@/library/data/queries'
import { useFavorite } from '@/library/marks/use-favorite'
import type { MediaPage, MediaPost } from '@/library/model/api.gen'
import { NO_FILTERS } from '@/library/model/filters'
import {
  NO_MEDIA_FILTERS,
  holdsMediaList,
  mediaSearchParams,
  type MediaFilterUpdate,
  type MediaSearch,
} from '@/library/model/media-filters'
import { FavoriteButton } from '@/library/ui/favorite-button'
import { LoadError } from '@/library/ui/load-error'
import { useRetainedData } from '@/ui-kit/hooks/use-retained-data'
import { useTabActive } from '@/ui-kit/tab-activity'

function singleMediaType(view: MediaSearch['view']) {
  if (!Array.isArray(view)) return view
  return view.length === 1 ? view[0] : undefined
}

export function MediaScreen({ author, filters }: { author: string; filters: MediaSearch }) {
  const active = useTabActive()
  const router = useRouter()
  const player = usePlayerStore()
  const query = useQuery({
    ...mediaQuery(author, filters),
    subscribed: active,
    enabled: ({ state }) => active && !holdsMediaList(filters, state.data),
  })
  // Null clears the previous layout on a pending filter change. A hidden tab
  // retains its last render when the cache evicts an inactive query.
  const data = useRetainedData(query.data ?? (active ? null : undefined))
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const grid = useRef<MediaGridHandle>(null)
  const scope = mediaViewerScope(author, filters)

  const changeFilters = (update: MediaFilterUpdate): void => {
    if (!active) return
    void router.navigate({
      to: '/a/$author/media',
      params: { author },
      search: (previous) => ({
        ...previous,
        ...(typeof update === 'function' ? update(previous) : update),
        open: undefined,
      }),
    })
  }
  const show = (id: string): void => {
    if (!active) return
    const item = data?.items.find((candidate) => candidate.id === id)
    if (data && item?.kind === 'audio') {
      player.start(author, data, id)
      return
    }
    const step = Boolean(filters.open)
    void router.navigate({
      to: '/a/$author/media',
      params: { author },
      search: { ...filters, open: id },
      replace: step,
      state: (previous) =>
        step ? stepMediaViewerState(previous, scope) : openMediaViewerState(previous, scope),
    })
  }
  const close = (): void => {
    if (!active) return
    if (canCloseMediaViewerWithBack(router.history.location.state, scope)) {
      router.history.back()
      return
    }
    void router.navigate({
      to: '/a/$author/media',
      params: { author },
      search: { ...filters, open: undefined },
      replace: true,
      state: closeMediaViewerState,
    })
  }

  const renderMedia = (page: MediaPage) => {
    const props = { author, page, scroller, active, listKey: mediaSearchParams(filters).toString() }
    switch (singleMediaType(filters.view)) {
      case 'audio':
        return <AudioList {...props} />
      case 'files':
        return <FileList {...props} />
      case 'images':
      case 'videos':
      case undefined:
        return (
          <MediaGrid
            {...props}
            ref={grid}
            updating={Boolean((filters.fav || filters.unseen) && query.isFetching)}
            onOpen={show}
            renderFavorite={(postId) => {
              const post = page.posts[postId]
              return post && <MediaFavorite author={author} postId={postId} post={post} />
            }}
          />
        )
    }
  }

  return (
    <section aria-label="Author media" className="flex h-full min-h-0 flex-col">
      <MediaFiltersBar
        author={author}
        filters={filters}
        total={data?.items.length}
        updating={query.isFetching}
        onChange={changeFilters}
      />
      {query.isError && <LoadError error={query.error} />}
      {!data && !query.isError && (
        <p role="status" className="p-8 text-muted-foreground">
          Loading media...
        </p>
      )}
      <div
        ref={setScroller}
        data-media-scroller=""
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
      >
        {data && (
          <div className="mx-auto w-full max-w-[1400px] px-2 pt-1 pb-10 md:px-6 md:pt-0.5">
            {!data.items.length && <MediaEmpty filters={filters} onChange={changeFilters} />}
            {renderMedia(data)}
          </div>
        )}
      </div>
      {data && (
        <MediaViewer
          author={author}
          data={data}
          openId={filters.open}
          active={active}
          onShow={show}
          onClose={close}
          onRestoreFocus={async (id) => {
            if (await grid.current?.focusItem(id)) return true
            if (document.activeElement !== document.body) return false
            const fallback =
              scroller?.querySelector<HTMLButtonElement>('button[data-media-id]') ??
              scroller?.querySelector<HTMLButtonElement>('button:not(:disabled)')
            fallback?.focus({ preventScroll: true })
            return document.activeElement === fallback
          }}
          postHref={(id) => `/a/${encodeURIComponent(author)}/p/${encodeURIComponent(id)}`}
          onPost={(postId) => {
            void router.navigate({
              to: '/a/$author/p/$postId',
              params: { author, postId },
              search: { ...NO_FILTERS },
            })
          }}
        />
      )}
    </section>
  )
}

function MediaEmpty({
  filters,
  onChange,
}: {
  filters: MediaSearch
  onChange: (update: MediaFilterUpdate) => void
}) {
  const filtered = Boolean(filters.view || filters.tag || filters.unseen || filters.fav)
  return (
    <div className="flex flex-col items-center gap-3 p-8 text-center text-sm text-muted-foreground">
      <p role="status">
        {filtered ? 'No items match these filters.' : 'No downloaded media in this view.'}
      </p>
      {filtered && (
        <button
          type="button"
          className="rounded-md border bg-card px-3 py-1.5 text-[13px] text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onChange((previous) => ({ ...NO_MEDIA_FILTERS, order: previous.order }))}
        >
          Reset filters
        </button>
      )}
    </div>
  )
}

function MediaFavorite({
  author,
  postId,
  post,
}: {
  author: string
  postId: string
  post: MediaPost
}) {
  const mark = useFavorite(author, { ...post, id: postId })
  if (post.access === 'locked') return null
  return (
    <>
      <FavoriteButton
        favorite={post.favorite}
        postTitle={post.title.trim() || 'Untitled post'}
        pending={mark.pending}
        onToggle={mark.toggle}
        className="relative size-7 rounded-full bg-black/55 text-white hover:bg-black/75 [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-[5px]"
        iconClassName="size-4"
      />
      {mark.error && (
        <p
          role="alert"
          className="absolute top-8 right-0 z-20 w-44 max-w-[calc(100vw/3-14px)] rounded-md border bg-popover p-2 text-xs wrap-anywhere text-popover-foreground shadow-lg"
        >
          {mark.error}
        </p>
      )}
    </>
  )
}
