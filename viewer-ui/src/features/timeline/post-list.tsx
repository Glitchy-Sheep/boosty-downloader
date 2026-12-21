import {
  defaultRangeExtractor,
  observeElementOffset,
  useVirtualizer,
  type Range,
  type VirtualizerOptions,
} from '@tanstack/react-virtual'
import { SearchX } from 'lucide-react'
import {
  memo,
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { flushSync } from 'react-dom'

import type { PostSelection } from '@/features/timeline/hooks/use-post-selection'
import { MATCH_ROW_HEIGHT, POST_ROW_HEIGHT, rowMetrics } from '@/features/timeline/model/sidebar'
import {
  buildTimeline,
  type MonthTarget,
  type TimelineRow,
} from '@/features/timeline/model/timeline'
import {
  timelineAnchorAt,
  timelineAnchorOffset,
  timelineExtent,
  type TimelineAnchor,
} from '@/features/timeline/model/timeline-anchor'
import { MonthScrubber } from '@/features/timeline/month-scrubber'
import { PostRow, type PostRowProps } from '@/features/timeline/post-row'
import { DOCKED_QUERY } from '@/features/timeline/sidebar-layout'
import type { TimelineSession } from '@/features/timeline/timeline-session'
import { useFavorite } from '@/library/marks/use-favorite'
import type { PostRow as PostSummary } from '@/library/model/api.gen'
import { useMediaQuery } from '@/ui-kit/hooks/use-media-query'

type PostListProps = {
  author: string
  posts: PostSummary[] | undefined
  currentId: string | undefined
  listKey: string
  isStale: boolean
  navigationDisabled: boolean
  width: number
  selection?: PostSelection | undefined
  emptyMessage: string
  hideEmpty?: boolean
  postHref: (id: string) => string
  onPost: (id: string) => void
  timelineSession?: TimelineSession | undefined
}

type ShownSelection = { listKey: string; currentId: string | undefined }
type AppliedTimeline = { height: number; monthHeight: number; rows: TimelineRow[] }
type TimelineOffsetObserver = VirtualizerOptions<HTMLDivElement, Element>['observeElementOffset']
type TimelineOffsetListener = Parameters<TimelineOffsetObserver>[1]

/** A bounded timeline keeps only nearby posts and their active month mounted. */
export function PostList({
  author,
  posts,
  currentId,
  listKey,
  isStale,
  navigationDisabled,
  width,
  selection,
  emptyMessage,
  hideEmpty,
  postHref,
  onPost,
  timelineSession,
}: PostListProps) {
  'use no memo'

  const monthHeight = useMediaQuery(DOCKED_QUERY) ? 34 : 44
  const scrollRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [minimumOffset, setMinimumOffset] = useState(0)
  const applied = useRef<AppliedTimeline | null>(null)
  const keptAnchor = useRef<TimelineAnchor | null>(null)
  const restoredOffset = useRef<number | null>(null)
  const restoring = useRef(false)
  const notifyOffset = useRef<TimelineOffsetListener | null>(null)
  const shown = useRef<ShownSelection | null>(null)
  const restoredSession = useRef(false)
  const rememberTimeline = useCallback(
    (anchor: TimelineAnchor | null): void => {
      if (timelineSession && shown.current) timelineSession.current = { ...shown.current, anchor }
    },
    [timelineSession],
  )
  const { rows, monthIndexes, monthTargets, rowIndexById } = useMemo(
    () => buildTimeline(posts ?? []),
    [posts],
  )
  const stickyIndex = useRef(0)
  const sizeOf = useCallback(
    (row: TimelineRow): number => {
      if (row.kind === 'month') return monthHeight
      return row.post.match?.text ? MATCH_ROW_HEIGHT : POST_ROW_HEIGHT
    },
    [monthHeight],
  )
  const rangeExtractor = useCallback(
    (range: Range): number[] => {
      stickyIndex.current = monthIndexes.findLast((index) => index <= range.startIndex) ?? 0
      return [...new Set([stickyIndex.current, ...defaultRangeExtractor(range)])].sort(
        (first, second) => first - second,
      )
    },
    [monthIndexes],
  )
  const rowAt = useCallback(
    (index: number): TimelineRow => {
      const row = rows[index]
      if (!row) throw new RangeError('Timeline row index is out of bounds')
      return row
    },
    [rows],
  )
  const getItemKey = useCallback(
    (index: number): string => {
      const row = rowAt(index)
      return `${row.kind}:${row.key}`
    },
    [rowAt],
  )
  const observeOffset = useCallback<TimelineOffsetObserver>(
    (instance, notify) => {
      notifyOffset.current = notify
      const disconnect = observeElementOffset(instance, (offset, scrolling) => {
        const element = instance.scrollElement
        const previous = applied.current
        const isRestoredOffset =
          restoredOffset.current !== null && Math.abs(offset - restoredOffset.current) <= 1
        const sameGeometry =
          element &&
          previous &&
          monthHeight === previous.monthHeight &&
          element.clientHeight === previous.height
        const readerScroll = !restoring.current && !isRestoredOffset && sameGeometry
        // Native clamping during reflow must not replace the last stable row anchor.
        if (readerScroll) {
          keptAnchor.current = timelineAnchorAt(instance.measurementsCache, offset, monthHeight)
          rememberTimeline(keptAnchor.current)
          restoredOffset.current = null
          setMinimumOffset(offset)
        }
        notify(offset, Boolean(scrolling && readerScroll))
      })
      return () => {
        notifyOffset.current = null
        disconnect?.()
      }
    },
    [rememberTimeline, monthHeight],
  )
  // Virtualizer methods read mutable state; this component opts out of compiler memoization.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => sizeOf(rowAt(index)),
    getItemKey,
    rangeExtractor,
    overscan: 8,
    scrollPaddingStart: monthHeight,
    observeElementOffset: observeOffset,
  })

  const restoreGeometry = useEffectEvent(() => {
    const element = scrollRef.current
    const inner = innerRef.current
    if (!element || !inner || element.offsetWidth !== width || element.clientHeight <= 0) return
    const previous = applied.current
    const geometry = { height: element.clientHeight, monthHeight, rows }
    let resumed = false
    if (!restoredSession.current && !isStale) {
      restoredSession.current = true
      const saved = timelineSession?.current
      if (saved?.listKey === listKey && saved.currentId === currentId) {
        keptAnchor.current = saved.anchor
        shown.current = { listKey, currentId }
        resumed = true
      }
    }
    if (
      !resumed &&
      previous?.height === geometry.height &&
      previous.monthHeight === monthHeight &&
      previous.rows === rows
    )
      return
    const anchor =
      keptAnchor.current ??
      timelineAnchorAt(virtualizer.measurementsCache, element.scrollTop, monthHeight)
    restoring.current = true
    virtualizer.measure()
    const logicalHeight = virtualizer.getTotalSize()
    const target =
      anchor && timelineAnchorOffset(anchor, virtualizer.measurementsCache, monthHeight)
    const lastOffset = Math.max(0, logicalHeight - geometry.height)
    const offset = target ?? Math.min(element.scrollTop, lastOffset)
    const extent = timelineExtent(logicalHeight, offset)
    inner.style.height = extent.height
    inner.style.minHeight = `${extent.minHeight}px`
    setMinimumOffset(offset)
    applied.current = geometry
    virtualizer.scrollToOffset(offset)
    restoredOffset.current = element.scrollTop
    keptAnchor.current =
      target === null
        ? timelineAnchorAt(virtualizer.measurementsCache, element.scrollTop, monthHeight)
        : anchor
    rememberTimeline(keptAnchor.current)
    // The restored viewport needs its virtual rows before the browser's scroll event.
    notifyOffset.current?.(element.scrollTop, false)
    restoring.current = false
  })
  useLayoutEffect(() => restoreGeometry())
  const hasPosts = Boolean(posts?.length)
  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const observer = new ResizeObserver(() => flushSync(() => restoreGeometry()))
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasPosts])

  const navigateTimeline = (move: () => void, minimum = 0): void => {
    restoring.current = true
    if (innerRef.current) {
      const extent = timelineExtent(virtualizer.getTotalSize(), minimum)
      innerRef.current.style.height = extent.height
      innerRef.current.style.minHeight = `${extent.minHeight}px`
    }
    move()
    const offset = scrollRef.current?.scrollTop ?? 0
    keptAnchor.current = timelineAnchorAt(virtualizer.measurementsCache, offset, monthHeight)
    rememberTimeline(keptAnchor.current)
    restoredOffset.current = offset
    setMinimumOffset(offset)
    notifyOffset.current?.(offset, false)
    restoring.current = false
  }

  const currentIndex = currentId === undefined ? undefined : rowIndexById.get(currentId)
  useLayoutEffect(() => {
    if (!posts?.length || isStale) return
    const previous = shown.current
    shown.current = { listKey, currentId }
    if (previous?.listKey !== listKey) {
      navigateTimeline(() => {
        if (currentIndex === undefined) virtualizer.scrollToOffset(0)
        else virtualizer.scrollToIndex(currentIndex, { align: 'center' })
      })
    } else if (previous.currentId !== currentId && currentIndex !== undefined) {
      navigateTimeline(() => virtualizer.scrollToIndex(currentIndex, { align: 'auto' }))
    }
  })

  const metrics = rowMetrics(width)
  const rowStyle = {
    '--post-month-height': `${monthHeight}px`,
    '--cover-w': `${metrics.coverWidth}px`,
    '--row-gap': `${metrics.gap}px`,
    '--row-pad-x': `${metrics.padX}px`,
  } as CSSProperties
  if (!posts) return <ListSkeleton style={rowStyle} />
  if (!posts.length) {
    if (hideEmpty)
      return (
        <span className="sr-only" role="status">
          {emptyMessage}
        </span>
      )
    return (
      <div
        role="status"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-[13px] text-muted-foreground"
      >
        <SearchX aria-hidden="true" className="size-5" />
        {emptyMessage}
      </div>
    )
  }

  const virtualItems = virtualizer.getVirtualItems()
  const activeMonth = rows[stickyIndex.current]
  const currentMonth = activeMonth?.kind === 'month' ? activeMonth.key : undefined

  const jump = (target: MonthTarget): void => {
    // A short final month still needs enough scroll range to reach the sticky edge.
    const top = virtualizer.measurementsCache[target.firstPostIndex - 1]!.start
    flushSync(() => navigateTimeline(() => virtualizer.scrollToOffset(top), top))
    scrollRef.current
      ?.querySelector<HTMLButtonElement>('[data-pinned="true"] button')
      ?.focus({ preventScroll: true })
  }

  return (
    <div
      ref={scrollRef}
      data-post-list=""
      aria-label="Post timeline"
      aria-busy={isStale}
      onScroll={selection?.menu ? selection.closeMenu : undefined}
      // Keyboard focus lets users scroll the timeline without selecting a post.
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      style={rowStyle}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      <div
        ref={innerRef}
        className="relative w-full"
        style={timelineExtent(virtualizer.getTotalSize(), minimumOffset)}
      >
        {virtualItems.map((item) => {
          const row = rowAt(item.index)
          const pinned = item.index === stickyIndex.current
          return (
            <div
              key={item.key}
              className={pinned ? 'sticky top-0 z-10' : 'absolute top-0 left-0 w-full'}
              style={{
                height: item.size,
                transform: pinned ? undefined : `translateY(${item.start}px)`,
              }}
            >
              {row.kind === 'month' ? (
                <MonthScrubber
                  month={row}
                  months={monthTargets}
                  currentKey={currentMonth}
                  disabled={navigationDisabled}
                  onMonth={jump}
                />
              ) : (
                <MarkedPostRow
                  author={author}
                  post={row.post}
                  current={row.post.id === currentId}
                  href={postHref(row.post.id)}
                  onSelect={onPost}
                  selection={selection}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

type MarkedPostRowProps = Omit<PostRowProps, 'favorite'>

const MarkedPostRow = memo(function MarkedPostRow(props: MarkedPostRowProps) {
  const favorite = useFavorite(props.author, props.post.id)
  return <PostRow {...props} favorite={favorite} />
})

function ListSkeleton({ style }: { style: CSSProperties }) {
  return (
    <div
      role="status"
      aria-label="Loading posts"
      className="relative flex-1 overflow-hidden"
      style={style}
    >
      <span className="sr-only">Loading posts...</span>
      {Array.from({ length: 9 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          style={{ height: POST_ROW_HEIGHT }}
          className="post-row flex"
        >
          <div className="post-row-cover shrink-0 rounded-[6px] bg-muted motion-safe:animate-pulse" />
          <div className="flex flex-1 flex-col gap-1">
            <div className="h-3.5 w-11/12 rounded bg-muted" />
            <div className="h-3.5 w-2/3 rounded bg-muted" />
            <div className="mt-1 h-3 w-1/3 rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  )
}
