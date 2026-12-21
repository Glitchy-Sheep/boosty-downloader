import { ChevronDown, LoaderCircle, SquareCheck, X } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react'

import { SortOrder } from '@/features/filters'
import { BulkMarks } from '@/features/timeline/bulk-marks'
import type { PostSelection } from '@/features/timeline/hooks/use-post-selection'
import type { PostList as PostPage } from '@/library/model/api.gen'
import type { Filters } from '@/library/model/filters'
import { formatCount, plural } from '@/library/ui/format'
import { cn } from '@/ui-kit/cn'
import { ControlTooltip } from '@/ui-kit/control-tooltip'

type ResultActionsProps = {
  author: string
  filters: Filters
  posts: PostPage | undefined
  loading: boolean
  updating: boolean
  error: Error | null
  docked: boolean
  root: RefObject<HTMLElement | null>
  selection: PostSelection
  onOrder: (oldest: boolean) => void
}

function resultCount(posts: PostPage | undefined, loading: boolean, error: Error | null): string {
  if (posts) return plural(posts.total, 'post')
  if (error) return 'Posts unavailable'
  if (loading) return 'Loading posts...'
  return '0 posts'
}

function useSelectionFocus(selection: PostSelection, root: ResultActionsProps['root']) {
  const { selecting } = selection
  const selectButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const moveFocus = useRef(false)
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    const target = selecting ? cancelButton : selectButton
    target.current?.focus({ preventScroll: true })
  }, [selecting])
  const cancel = (): void => {
    moveFocus.current = true
    selection.cancel()
  }
  const onEscape = useEffectEvent((event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !(event.target instanceof Element)) return
    if (
      !root.current?.contains(event.target) ||
      event.target.closest('input, select, textarea, [role="menu"]')
    )
      return
    event.preventDefault()
    cancel()
  })
  useEffect(() => {
    if (!selecting) return
    const handle = (event: KeyboardEvent): void => onEscape(event)
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [selecting])
  function start() {
    moveFocus.current = true
    selection.start()
  }
  return { selectButton, cancelButton, start, cancel }
}

export function ResultActions({
  author,
  filters,
  posts,
  loading,
  updating,
  error,
  docked,
  root,
  selection,
  onOrder,
}: ResultActionsProps) {
  const { selecting, selected, menu } = selection
  const { selectButton, cancelButton, start, cancel } = useSelectionFocus(selection, root)
  return (
    <div className="post-result-actions">
      <span
        className={cn(
          'flex flex-1 items-center gap-1.5 font-semibold whitespace-nowrap tabular-nums',
          selecting ? 'text-primary' : 'text-foreground',
        )}
        aria-live="polite"
      >
        {selecting
          ? `${formatCount(selected.length)} selected`
          : resultCount(posts, loading, error)}
        {(loading || updating) && (
          <LoaderCircle
            aria-label="Updating posts"
            className="size-3.5 transition-opacity delay-200 duration-0 motion-safe:animate-spin starting:opacity-0"
          />
        )}
      </span>
      <BulkMarks
        author={author}
        filters={filters}
        posts={posts}
        disabled={selection.disabled}
        showTrigger={selecting && selected.length === 0}
      />
      {selecting ? (
        <>
          {selected.length > 0 && (
            <button
              type="button"
              className="post-select-button text-primary"
              aria-haspopup="menu"
              aria-expanded={Boolean(menu && !menu.postId)}
              disabled={selection.blocked}
              onClick={(event) => {
                if (menu) selection.closeMenu()
                else selection.showMenu(event.currentTarget)
              }}
            >
              Actions <ChevronDown aria-hidden="true" className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            ref={cancelButton}
            className="post-select-button w-9 md:w-[26px]"
            onClick={cancel}
            aria-label="Clear selection"
            title="Clear selection (Esc)"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </>
      ) : (
        <>
          <SortOrder oldest={filters.order === 'oldest'} onChange={onOrder} />
          <ControlTooltip active={docked} label="Select posts or Shift-click a range">
            <button
              ref={selectButton}
              type="button"
              className="post-select-button"
              aria-label="Select"
              disabled={selection.disabled || !posts?.rows.some((post) => post.access === 'open')}
              onClick={start}
            >
              <SquareCheck aria-hidden="true" className="size-3.5" />
              <span className="@max-[284px]/sidebar:sr-only">Select</span>
            </button>
          </ControlTooltip>
        </>
      )}
    </div>
  )
}
