import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { PostBody } from '@/features/posts/post-body'
import { PostPage } from '@/features/posts/post-page'
import { PostPane } from '@/features/posts/post-pane'
import {
  EmptyPostSearch,
  DockedLayout,
  MobileSidebar,
  Sidebar,
  usePostShortcuts,
  type AuthorSidebar,
  useSearchController,
  readPostShortcutContext,
  type TimelineSnapshot,
} from '@/features/timeline'
import { authorQuery, postQuery, tagsQuery, usePostList } from '@/library/data/queries'
import { usePostMarkActions, usePostMarks } from '@/library/marks/use-post-marks'
import { isAuthorPosts } from '@/library/model/author-tab'
import { hasFilters, NO_FILTERS, type Filters } from '@/library/model/filters'
import { stringifyViewerSearch, toggleChoice } from '@/library/model/url-search'
import { saveMediaPosition } from '@/library/playback/playback-mutations'
import type { SavePosition } from '@/library/playback/use-post-playback'
import { LoadingAuthor } from '@/library/ui/loading-author'
import { useRetainedData } from '@/ui-kit/hooks/use-retained-data'
import { TabActive, useTabActive } from '@/ui-kit/tab-activity'
import { TooltipActive } from '@/ui-kit/tooltip-activity'

function useSearchHistoryReset(author: string): number {
  const router = useRouter()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let previousPath = router.history.location.pathname
    return router.history.subscribe(({ action, location }) => {
      const withinPosts =
        isAuthorPosts(previousPath, author) && isAuthorPosts(location.pathname, author)
      previousPath = location.pathname
      if (!withinPosts) return
      switch (action.type) {
        case 'PUSH':
        case 'REPLACE':
          return
        case 'BACK':
        case 'FORWARD':
        case 'GO':
          setRevision((value) => value + 1)
      }
    })
  }, [router, author])
  return revision
}

/** Keep reading after a mark removes the last result from the current list. */
function useRetainMarkedPost(
  author: string,
  postId: string | undefined,
  filters: Filters,
  hadResults: boolean,
) {
  const [retained, setRetained] = useState<string>()
  const key =
    postId && (filters.unseen || filters.fav)
      ? JSON.stringify([author, postId, stringifyViewerSearch(filters)])
      : undefined
  const marksOnly =
    !filters.q && !filters.tag && !filters.kind && !filters.locked && !filters.incomplete
  const next = marksOnly || hadResults || retained === key ? key : undefined
  if (next !== retained) setRetained(next)
  return Boolean(next)
}

export function PostsScreen({
  author,
  postId,
  filters,
  sidebar,
  children,
}: {
  author: string
  postId: string | undefined
  filters: Filters
  sidebar: AuthorSidebar
  children: ReactNode
}) {
  const active = useTabActive()
  const navigate = useNavigate()
  const router = useRouter()
  const searchResetRevision = useSearchHistoryReset(author)
  const client = useQueryClient()
  const searchInput = useRef<HTMLInputElement>(null)
  const timelineSession = useRef<TimelineSnapshot | null>(null)
  const markActions = usePostMarkActions(author)
  const authorState = useQuery({ ...authorQuery(author), subscribed: active, enabled: active })
  const summary = useRetainedData(authorState.data)
  const posts = usePostList(author, filters, active)
  const postList = useRetainedData(posts.data)
  // Placeholder rows and the empty state both describe the last completed search.
  const resultFilters = useRetainedData(posts.isPlaceholderData ? undefined : filters) ?? filters
  const [playingPost, setPlayingPost] = useState<string>()
  const retained = useRetainMarkedPost(author, postId, resultFilters, Boolean(posts.data?.total))
  const retainReader = postId && (postId === playingPost || retained)
  const noMatches = Boolean(
    !retainReader &&
    summary?.posts &&
    posts.isSuccess &&
    postList?.total === 0 &&
    hasFilters(resultFilters),
  )
  const tags = useQuery({ ...tagsQuery(author), subscribed: active, enabled: active })
  usePostShortcuts({
    readContext: () =>
      active ? readPostShortcutContext(client, router.history.location, author) : null,
    onPost: (target) => {
      void router.navigate({
        to: '/a/$author/p/$postId',
        params: { author: target.author, postId: target.postId },
        search: target.filters,
      })
    },
    onSearch: () => sidebar.search(searchInput),
    onSidebar: sidebar.toggle,
    onSeen: (target) => {
      if (!noMatches) markActions.toggleSeen(target)
    },
    onFavorite: (target) => {
      if (!noMatches) markActions.toggleFavorite(target)
    },
  })

  const changeFilters = (next: Filters, options?: { replace?: boolean }): void => {
    if (!active) return
    if (postId) {
      void navigate({
        to: '/a/$author/p/$postId',
        params: { author, postId },
        search: next,
        replace: options?.replace ?? false,
      })
      return
    }
    void navigate({
      to: '/a/$author',
      params: { author },
      search: next,
      replace: options?.replace ?? false,
    })
  }
  const openPost = (id: string): void => {
    sidebar.mobile.close()
    void navigate({ to: '/a/$author/p/$postId', params: { author, postId: id }, search: filters })
  }
  const searchController = useSearchController({
    value: filters.q ?? '',
    onSearch: (q) => changeFilters({ ...filters, q: q || undefined }, { replace: true }),
    active,
    navigationRevision: searchResetRevision,
  })
  const postHref = (id: string): string =>
    `/a/${encodeURIComponent(author)}/p/${encodeURIComponent(id)}${stringifyViewerSearch(filters)}`
  const retryPosts = (): void => {
    if (!postId) {
      void router.invalidate()
      return
    }
    void posts.refetch()
  }

  if (!summary) return <LoadingAuthor />
  const postSidebar = (
    <TooltipActive value={active && sidebar.isOpen}>
      <Sidebar
        key={author}
        author={summary}
        filters={filters}
        resultFilters={resultFilters}
        searchController={searchController}
        timelineSession={timelineSession}
        searchInputRef={searchInput}
        posts={postList}
        tags={tags.data ?? []}
        currentId={postId}
        loading={posts.isPending}
        hideEmpty={noMatches}
        updating={posts.isPlaceholderData}
        error={posts.error}
        onRetry={retryPosts}
        tagsError={tags.error}
        onRetryTags={() => {
          void tags.refetch()
        }}
        onFilters={changeFilters}
        onPost={openPost}
        postHref={postHref}
      />
    </TooltipActive>
  )
  return (
    <>
      <DockedLayout
        controller={sidebar.layout}
        sidebar={postSidebar}
        pane={
          <PostPane
            author={author}
            postId={postId}
            onPlayback={setPlayingPost}
            empty={
              noMatches && (
                <EmptyPostSearch
                  query={resultFilters.q}
                  total={summary.posts}
                  onClearSearch={() => {
                    searchController.reset()
                    changeFilters({ ...filters, q: undefined })
                    sidebar.search(searchInput)
                  }}
                  onReset={() => {
                    searchController.reset()
                    changeFilters(NO_FILTERS)
                    sidebar.search(searchInput)
                  }}
                />
              )
            }
          >
            <TabActive value={active && !noMatches}>{children}</TabActive>
          </PostPane>
        }
      />
      <MobileSidebar controller={sidebar} searchInput={searchInput}>
        {postSidebar}
      </MobileSidebar>
    </>
  )
}

export function EmptyPostList({ filters }: { filters: Filters }) {
  const message = hasFilters(filters)
    ? 'No posts match these filters.'
    : 'No posts saved for this author.'
  return (
    <p role="status" className="p-8 text-muted-foreground">
      {message}
    </p>
  )
}

export function PostReader({
  author,
  postId,
  filters,
}: {
  author: string
  postId: string
  filters: Filters
}) {
  const active = useTabActive()
  const client = useQueryClient()
  const navigate = useNavigate()
  const router = useRouter()
  const postState = useQuery({ ...postQuery(author, postId), subscribed: active, enabled: active })
  const post = useRetainedData(postState.data)
  const posts = usePostList(author, filters, active)
  const titleMatched = Boolean(
    filters.q &&
    posts.isSuccess &&
    !posts.isPlaceholderData &&
    posts.data.rows.find((row) => row.id === postId)?.match?.text === null,
  )
  const marks = usePostMarks(author, postId)
  const savePosition = useCallback<SavePosition>(
    async (media, position, options) => {
      await saveMediaPosition(client, author, postId, media, position, options.keepalive)
    },
    [client, author, postId],
  )
  const changeFilters = (patch: Filters): void => {
    void navigate({
      to: '/a/$author/p/$postId',
      params: { author, postId },
      search: { ...filters, ...patch },
    })
  }
  if (!post) return <LoadingPost />
  return (
    <PostPage
      author={author}
      post={post}
      filters={filters}
      posts={posts.data}
      listPending={posts.isPending || posts.isPlaceholderData || posts.isError}
      favoritePending={marks.favorite.pending}
      favoriteError={marks.favorite.error}
      onFavorite={marks.favorite.toggle}
      seenPending={marks.seen.pending}
      seenError={marks.seen.error}
      onSeen={marks.seen.toggle}
      onTag={(tag) => changeFilters({ tag: toggleChoice(filters.tag, tag) })}
      onPost={(id) => {
        void navigate({
          to: '/a/$author/p/$postId',
          params: { author, postId: id },
          search: filters,
        })
      }}
      postHref={(id) =>
        `/a/${encodeURIComponent(author)}/p/${encodeURIComponent(id)}${stringifyViewerSearch(filters)}`
      }
    >
      <PostBody
        author={author}
        postId={postId}
        html={post.body_html}
        photoSource={post}
        media={post.media}
        query={filters.q}
        titleMatched={titleMatched}
        onClearSearch={() => changeFilters({ q: undefined })}
        onNavigate={(href) => {
          void router.navigate({ href })
        }}
        savePosition={savePosition}
      />
    </PostPage>
  )
}

export function LoadingPost() {
  return (
    <p role="status" className="p-8 text-muted-foreground">
      Loading post...
    </p>
  )
}
