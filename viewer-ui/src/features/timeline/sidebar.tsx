import { Heart } from 'lucide-react'
import { useId, useRef, useState, type ComponentProps, type RefObject } from 'react'

import { AuthorAvatar } from '@/features/authors'
import { PostFiltersBar } from '@/features/filters'
import { EmptyPostSearch } from '@/features/timeline/empty-post-search'
import { usePostSelection } from '@/features/timeline/hooks/use-post-selection'
import type { SearchController } from '@/features/timeline/hooks/use-search-controller'
import { PostList } from '@/features/timeline/post-list'
import { ResultActions } from '@/features/timeline/result-actions'
import { SearchBox } from '@/features/timeline/search-box'
import { SelectionMenu } from '@/features/timeline/selection-menu'
import { SelectionNotice } from '@/features/timeline/selection-notice'
import { DOCKED_QUERY } from '@/features/timeline/sidebar-layout'
import type { TimelineSession } from '@/features/timeline/timeline-session'
import type { Author, PostList as PostPage, TagCount } from '@/library/model/api.gen'
import {
  filtersSearchParams,
  hasFilters,
  NO_FILTERS,
  statusPatch,
  type Filters,
} from '@/library/model/filters'
import { formatCount, plural } from '@/library/ui/format'
import { cn } from '@/ui-kit/cn'
import { useElementWidth } from '@/ui-kit/hooks/use-element-width'
import { useMediaQuery } from '@/ui-kit/hooks/use-media-query'

import './post-timeline.css'

export type SidebarProps = {
  author: Author
  filters: Filters
  resultFilters?: Filters
  posts: PostPage | undefined
  tags: TagCount[]
  currentId?: string | undefined
  searchResetRevision?: number
  searchInputRef?: RefObject<HTMLInputElement | null> | undefined
  searchController?: SearchController | undefined
  timelineSession?: TimelineSession | undefined
  loading: boolean
  updating: boolean
  hideEmpty?: boolean
  error: Error | null
  tagsError?: Error | null
  onRetry: () => void
  onRetryTags?: () => void
  onFilters: (next: Filters, options?: { replace?: boolean }) => void
  onPost: (id: string) => void
  postHref: (id: string) => string
}

type SetFilters = (patch: Filters, replace?: boolean) => void

const RETRY =
  'rounded-sm text-primary underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50'

/** Author filters and a responsive virtual timeline share the current post selection. */
export function Sidebar(props: SidebarProps) {
  const {
    author,
    filters,
    resultFilters = filters,
    posts,
    tags,
    currentId,
    loading,
    updating,
    error,
    tagsError,
    onRetry,
    onRetryTags,
    onFilters,
    onPost,
    postHref,
  } = props
  const root = useRef<HTMLElement>(null)
  const [searchClearRevision, setSearchClearRevision] = useState(0)
  const setFilters: SetFilters = (patch, replace = false) =>
    onFilters({ ...filters, ...patch }, { replace })

  const docked = useMediaQuery(DOCKED_QUERY)
  const listKey = `${author.name}|${filtersSearchParams(filters)}`
  const disabled = loading || updating || error !== null
  const selection = usePostSelection({
    author: author.name,
    listKey,
    currentId,
    posts: posts?.rows ?? [],
    disabled,
  })
  const { selecting, selected, menu } = selection
  const reset = (all: boolean): void => {
    props.searchController?.reset()
    setSearchClearRevision((revision) => revision + 1)
    if (all) onFilters({ ...NO_FILTERS })
    else setFilters({ q: undefined }, true)
    props.searchInputRef?.current?.focus()
  }

  return (
    <aside
      ref={root}
      data-post-selecting={selecting ? '' : undefined}
      aria-label={`Posts of ${author.title || author.name}`}
      className="@container/sidebar relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-card"
    >
      <div className="post-sidebar-controls">
        <AuthorSummary
          author={author}
          matching={posts?.total}
          filters={filters}
          setFilters={setFilters}
        />
        <SearchBox
          controller={props.searchController}
          value={filters.q ?? ''}
          onSearch={(q) => setFilters({ q: q || undefined }, true)}
          resetRevision={searchClearRevision}
          navigationRevision={props.searchResetRevision}
          inputRef={props.searchInputRef}
        />
        <PostFiltersBar author={author.name} tags={tags} filters={filters} onChange={setFilters} />
        <SidebarError resource="tags" error={tagsError} retry={onRetryTags} />

        <ResultActions
          author={author.name}
          filters={filters}
          posts={posts}
          loading={loading}
          updating={updating}
          error={error}
          docked={docked}
          root={root}
          selection={selection}
          onOrder={(oldest) => setFilters({ order: oldest ? 'oldest' : undefined })}
        />
      </div>
      <SidebarError resource="posts" error={error} retry={onRetry} />

      {!docked && !loading && !error && posts?.total === 0 && author.posts > 0 ? (
        <EmptyPostSearch
          query={resultFilters.q}
          total={author.posts}
          onClearSearch={() => reset(false)}
          onReset={() => reset(true)}
        />
      ) : (
        (!error || posts) && (
          <ResizablePostList
            timelineSession={props.timelineSession}
            author={author.name}
            posts={posts?.rows}
            currentId={currentId}
            listKey={listKey}
            isStale={updating}
            navigationDisabled={disabled}
            selection={selection}
            emptyMessage={author.posts === 0 ? 'No posts yet.' : 'No posts match the filters.'}
            hideEmpty={props.hideEmpty ?? false}
            postHref={postHref}
            onPost={onPost}
          />
        )
      )}
      {menu && !selection.blocked && selected.length > 0 && (
        <SelectionMenu anchor={menu} selection={selection} />
      )}
      <SelectionNotice selection={selection} sidebar={root} />
    </aside>
  )
}

function SidebarError({
  resource,
  error,
  retry,
}: {
  resource: 'tags' | 'posts'
  error: Error | null | undefined
  retry: (() => void) | undefined
}) {
  if (!error) return null
  return (
    <div className={resource === 'tags' ? 'text-[12px]' : 'border-b px-4 py-3 text-[13px]'}>
      <p role="alert">{error.message || `Could not load ${resource}.`}</p>
      {retry && (
        <button type="button" onClick={retry} className={cn(RETRY, resource === 'posts' && 'mt-1')}>
          Retry {resource}
        </button>
      )}
    </div>
  )
}

/** Only the virtual list needs synchronous layout updates while resizing the sidebar. */
function ResizablePostList(props: Omit<ComponentProps<typeof PostList>, 'width'>) {
  const viewport = useRef<HTMLDivElement>(null)
  const width = useElementWidth(viewport, { synchronous: true })
  return (
    <div ref={viewport} className="flex min-h-[120px] flex-1 flex-col">
      {width !== null && <PostList {...props} width={width} />}
    </div>
  )
}

type AuthorSummaryProps = {
  author: Author
  matching: number | undefined
  filters: Filters
  setFilters: SetFilters
}

function AuthorSummary({ author, matching, filters, setFilters }: AuthorSummaryProps) {
  const id = useId()
  const total = hasFilters(filters) ? (matching ?? author.posts) : author.posts
  return (
    <div className="mb-[3px] flex items-center gap-[11px] @max-[315px]/sidebar:gap-1.5">
      <AuthorAvatar author={author} className="size-10 @max-[315px]/sidebar:size-[30px]" />
      <div className="min-w-0">
        <div className="truncate text-[15px] leading-[1.3] font-semibold">
          {author.title || author.name}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-[5px] text-xs text-muted-foreground">
          <button
            type="button"
            className="min-h-6 rounded-sm whitespace-nowrap hover:text-foreground hover:underline"
            aria-label="Clear the status filter"
            aria-describedby={`${id}-count`}
            title="Clear the status filter"
            onClick={() => setFilters(statusPatch(undefined))}
          >
            <span id={`${id}-count`}>{plural(total, 'post')}</span>
          </button>
          <button
            type="button"
            className="post-stat text-primary"
            aria-pressed={Boolean(filters.unseen)}
            aria-label="Unseen posts"
            aria-describedby={`${id}-unseen`}
            onClick={() => setFilters(statusPatch(filters.unseen ? undefined : 'unseen'))}
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            <span id={`${id}-unseen`}>{formatCount(author.unseen)} unseen</span>
          </button>
          <button
            type="button"
            className="post-stat text-(--favorite)"
            aria-pressed={Boolean(filters.fav)}
            aria-label="Favorite posts"
            aria-describedby={`${id}-favorite`}
            onClick={() => setFilters(statusPatch(filters.fav ? undefined : 'fav'))}
          >
            <Heart aria-hidden="true" className="size-3" />
            <span id={`${id}-favorite`}>{plural(author.favorites, 'favorite')}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
