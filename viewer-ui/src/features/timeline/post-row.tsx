import { AudioLines, Check, Film, ImageIcon, Lock, Paperclip, type LucideIcon } from 'lucide-react'
import { useId, type KeyboardEvent, type MouseEvent } from 'react'

import type { PostSelection } from '@/features/timeline/hooks/use-post-selection'
import { PostThumbnail } from '@/features/timeline/post-thumbnail'
import { isPostUnread } from '@/library/marks/post-marks'
import type { MediaCounts, PostRow as PostSummary } from '@/library/model/api.gen'
import { formatDay } from '@/library/model/dates'
import { FavoriteButton } from '@/library/ui/favorite-button'
import { plural } from '@/library/ui/format'
import { Highlighted } from '@/library/ui/highlighted'
import { UpdatedBadge } from '@/library/ui/updated-badge'
import { cn } from '@/ui-kit/cn'

type MediaLabel = { kind: keyof MediaCounts; icon: LucideIcon; one: string; many: string }
const MEDIA: readonly MediaLabel[] = [
  { kind: 'videos', icon: Film, one: 'video', many: 'videos' },
  { kind: 'images', icon: ImageIcon, one: 'photo', many: 'photos' },
  { kind: 'files', icon: Paperclip, one: 'file', many: 'files' },
  { kind: 'audio', icon: AudioLines, one: 'audio track', many: 'audio tracks' },
]

type RowFavorite = { toggle: () => void; pending: boolean; error: string | null }
export type PostRowProps = {
  author: string
  post: PostSummary
  current: boolean
  href: string
  onSelect: (id: string) => void
  favorite: RowFavorite
  selection?: PostSelection | undefined
}

function stateDescription(post: PostSummary): string {
  const states: string[] = []
  if (post.access === 'open') states.push(isPostUnread(post) ? 'Unseen' : 'Seen')
  else if (post.seen) states.push('Seen')
  if (post.access === 'locked') states.push('Locked')
  if (post.favorite) states.push('Favorite')
  if (post.updated) states.push('Updated since seen')
  if (post.missing_media > 0) states.push(`${plural(post.missing_media, 'missing piece')}`)
  return `${states.join('. ')}.`
}

function rowInteraction({ post, selection, onSelect }: PostRowProps) {
  const locked = post.access === 'locked'
  const manual = Boolean(selection?.manual)
  const asButton = manual || (selection?.selecting && !locked)
  const selected = !locked && Boolean(selection?.ids?.has(post.id))
  const canChoose = selection && !selection.disabled
  const select = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (
      canChoose &&
      event.button === 0 &&
      (event.shiftKey || manual || event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault()
      if (event.shiftKey) selection.span(post.id)
      else if (!locked) selection.toggle(post.id)
      return
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    if (manual) return
    selection?.cancel()
    onSelect(post.id)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLAnchorElement>): void => {
    if (!canChoose) return
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      selection.context(post, { trigger: event.currentTarget })
    } else if (event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      selection.span(post.id)
    } else if (asButton && event.key === ' ') {
      event.preventDefault()
      event.currentTarget.click()
    }
  }
  const onContextMenu = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!canChoose) return
    event.preventDefault()
    selection.context(post, {
      trigger: event.currentTarget,
      point: { x: event.clientX, y: event.clientY },
    })
  }
  return {
    asButton,
    disabled: manual && locked,
    selected,
    showCheck: !locked && (manual || selected),
    menuEnabled: canChoose && !locked,
    select,
    onKeyDown,
    onContextMenu,
  }
}

/** Rows share geometry through the virtual list's CSS properties. */
export function PostRow(props: PostRowProps) {
  const { author, post, current, href, favorite, selection } = props
  const id = useId()
  const locked = post.access === 'locked'
  const unread = isPostUnread(post)
  const controls = rowInteraction(props)
  const highlighted = controls.selected || (current && !selection?.selecting)

  return (
    <div data-post-row={post.id} className="group/row relative h-full">
      <a
        href={href}
        onClick={controls.select}
        onKeyDown={controls.onKeyDown}
        onContextMenu={controls.onContextMenu}
        data-post-id={post.id}
        role={controls.asButton ? 'button' : undefined}
        aria-haspopup={controls.menuEnabled ? 'menu' : undefined}
        aria-expanded={controls.menuEnabled ? selection?.menu?.postId === post.id : undefined}
        aria-keyshortcuts={controls.menuEnabled ? 'Shift+F10 Shift+Enter Shift+Space' : undefined}
        aria-pressed={selection?.selecting && !locked ? controls.selected : undefined}
        aria-disabled={controls.disabled || undefined}
        aria-current={current ? 'page' : undefined}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-state`}
        className={cn(
          'post-row relative flex h-full outline-none transition-colors select-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset',
          highlighted && 'bg-primary-soft hover:bg-primary-soft',
          controls.selected && 'post-selected',
          controls.disabled && 'cursor-default opacity-60',
        )}
      >
        {highlighted && (
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
        )}
        <RowCover
          author={author}
          post={post}
          unread={unread}
          selected={controls.selected}
          showCheck={controls.showCheck}
        />
        <RowDetails titleId={`${id}-title`} post={post} unread={unread} error={favorite.error} />
        <span id={`${id}-state`} hidden>
          {stateDescription(post)}
        </span>
      </a>
      {!locked && (
        <FavoriteButton
          favorite={post.favorite}
          pending={favorite.pending}
          onToggle={favorite.toggle}
          iconClassName="size-3"
          className={cn(
            'absolute right-[calc(var(--row-pad-x)-6px)] bottom-2 size-6',
            !post.favorite &&
              'pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100',
          )}
        />
      )}
    </div>
  )
}

type RowCoverProps = {
  author: string
  post: PostSummary
  unread: boolean
  selected: boolean
  showCheck: boolean
}

function RowCover({ author, post, unread, selected, showCheck }: RowCoverProps) {
  return (
    <div className="post-row-cover relative shrink-0">
      <PostThumbnail author={author} post={post} className="size-full" />
      {unread && (
        <span
          aria-hidden="true"
          className="absolute -top-[3px] -right-0.5 size-2.5 rounded-full bg-primary ring-2 ring-card"
        />
      )}
      {post.updated && <UpdatedBadge className="absolute top-1 left-1" />}
      {showCheck && (
        <span
          aria-hidden="true"
          className={cn(
            'absolute bottom-1 left-1 grid size-[18px] place-items-center rounded-[5px] ring-1 ring-black/65',
            selected
              ? 'bg-primary text-primary-foreground'
              : 'border border-white/60 bg-black/65 text-transparent',
          )}
        >
          <Check className="size-3.5" strokeWidth={2.4} />
        </span>
      )}
    </div>
  )
}

type RowDetailsProps = {
  titleId: string
  post: PostSummary
  unread: boolean
  error: string | null
}

function RowDetails({ titleId, post, unread, error }: RowDetailsProps) {
  const snippet = post.match?.text
  return (
    <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
      <div className="min-w-0">
        <div
          id={titleId}
          className={cn(
            'post-row-title wrap-anywhere font-semibold',
            unread ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <PostTitle post={post} />
        </div>
        {snippet && (
          <p className="mt-1 line-clamp-2 text-[12.5px] leading-4 wrap-anywhere text-muted-foreground">
            <Highlighted runs={snippet} />
          </p>
        )}
      </div>
      <div
        className={cn(
          'flex h-4 min-w-0 items-center gap-[5px] overflow-hidden text-[11.5px] text-muted-foreground',
          post.access === 'open' && 'pr-5',
        )}
      >
        <time dateTime={post.created_at} className="shrink-0">
          {formatDay(post.created_at)}
        </time>
        {error ? (
          <span role="alert" title={error} className="min-w-0 truncate text-destructive">
            {error}
          </span>
        ) : (
          <RowContent post={post} />
        )}
        {post.missing_media > 0 && (
          <span
            title={plural(post.missing_media, 'missing piece')}
            className="ml-auto shrink-0 text-[11px]"
          >
            {post.missing_media} missing
          </span>
        )}
      </div>
    </div>
  )
}

function RowContent({ post }: { post: PostSummary }) {
  if (post.access === 'locked') return <LockedTier tier={post.tier} />
  return <MediaIcons counts={post.counts} />
}

function PostTitle({ post }: { post: PostSummary }) {
  if (!post.title.trim()) return 'Untitled post'
  return <Highlighted runs={post.match?.title} text={post.title} />
}

function LockedTier({ tier }: { tier: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <Lock aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{tier || 'Locked post'}</span>
    </span>
  )
}

function MediaIcons({ counts }: { counts: MediaCounts }) {
  return (
    <span className="flex h-4 min-w-0 flex-wrap content-start gap-x-[5px] overflow-hidden @max-[360px]/sidebar:gap-x-0.5">
      {MEDIA.filter(({ kind }) => counts[kind] > 0).map(({ kind, icon: Icon, one, many }) => (
        <span
          key={kind}
          title={plural(counts[kind], one, many)}
          className="relative inline-flex h-4 shrink-0 items-center gap-0.5 tabular-nums @max-[360px]/sidebar:gap-px"
        >
          <Icon aria-hidden="true" className="size-3" />
          <span aria-hidden="true">{counts[kind]}</span>
          <span className="sr-only">{plural(counts[kind], one, many)}</span>
        </span>
      ))}
    </span>
  )
}
