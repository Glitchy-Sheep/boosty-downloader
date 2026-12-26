import { ArrowUpRight, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import {
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'

import { FileActions, useFileNoticeHost, useMediaFileActions } from '@/features/files'
import { bindPhotoSurface } from '@/features/preview/photo-surface'
import { useFavorite } from '@/library/marks/use-favorite'
import type { MediaItem, MediaPost } from '@/library/model/api.gen'
import { formatDate } from '@/library/model/dates'
import { displayFileName, fileNameOnDisk } from '@/library/model/file-presentation'
import { displayedPostTitle } from '@/library/model/post-presentation'
import { FavoriteButton } from '@/library/ui/favorite-button'
import { useEscapeLayer } from '@/ui-kit/escape-key'

type ViewerSource = {
  author: string
  item: MediaItem
  post: Pick<MediaPost, 'title' | 'access' | 'favorite'>
  link?: { href: string; onPost: (id: string) => void }
}

type ViewerDialogProps = {
  kind: 'media' | 'image'
  open: boolean
  index: number
  total: number
  source: ViewerSource | undefined
  fallback?: string | undefined
  previous: (() => void) | undefined
  next: (() => void) | undefined
  onRestoreFocus: () => void
  onClose: () => void
  children: ReactNode
}

function focusPhotoViewer(event: PointerEvent<HTMLDivElement>) {
  if (
    !(event.target instanceof HTMLPictureElement) ||
    event.pointerType !== 'mouse' ||
    event.button !== 0 ||
    event.ctrlKey
  )
    return
  event.preventDefault()
  event.currentTarget.focus({ preventScroll: true })
}

/** Gallery and post photos share the same controls. Each caller owns its order and focus target. */
export function ViewerDialog({
  kind,
  open,
  index,
  total,
  source,
  fallback,
  previous,
  next,
  onRestoreFocus,
  onClose,
  children,
}: ViewerDialogProps) {
  const content = useRef<HTMLDivElement>(null)
  const noticeHost = useFileNoticeHost()
  useEscapeLayer(open, content, onClose)
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return
    if (
      event.target instanceof HTMLMediaElement ||
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    )
      return
    if (event.key === 'ArrowLeft' && previous) previous()
    else if (event.key === 'ArrowRight' && next) next()
    else return
    event.preventDefault()
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!value && open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/95" />
        <Dialog.Content
          ref={content}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onKeyDown={move}
          onPointerDown={focusPhotoViewer}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            content.current?.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onRestoreFocus()
          }}
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
        >
          <Dialog.Title className="sr-only">
            {kind === 'media' ? 'Media viewer' : 'Post image viewer'}
          </Dialog.Title>
          <div className="flex min-h-14 shrink-0 items-center gap-1.5 bg-black/60 px-2 py-2 md:gap-3 md:px-5">
            <span className="shrink-0 text-[13px] text-white/70 tabular-nums" aria-live="polite">
              {index + 1} / {total}
            </span>
            {source ? (
              <>
                <Caption source={source} />
                {source.post.access === 'open' && (
                  <ViewerFavorite
                    source={source}
                    focusViewer={() => content.current?.focus({ preventScroll: true })}
                  />
                )}
                <ViewerActions
                  key={source.item.id}
                  source={source}
                  onOpen={() => content.current?.querySelector('video')?.pause()}
                />
              </>
            ) : (
              <span className="min-w-0 flex-1 truncate text-sm">{fallback}</span>
            )}
            <Dialog.Close
              aria-label={`Close ${kind} viewer`}
              aria-keyshortcuts="Escape"
              title="Close (Esc)"
              className="grid size-10 shrink-0 place-items-center rounded-lg outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white md:size-9"
            >
              <X aria-hidden="true" size={20} />
            </Dialog.Close>
          </div>
          {/* Video and arrows share the middle row. Playback messages use the space above and below. */}
          <div className="relative mb-4 grid min-h-0 flex-1 grid-cols-1 grid-rows-[1fr_minmax(0,max-content)_1fr] place-items-center px-2 md:px-16">
            {children}
            {previous && <ViewerStep label={`Previous ${kind}`} onClick={previous} />}
            {next && <ViewerStep label={`Next ${kind}`} forward onClick={next} />}
          </div>
          <div ref={noticeHost} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function ViewerPhoto({ src, alt }: { src: string; alt: string }) {
  return (
    <picture ref={bindPhotoSurface} className="row-span-full size-full min-h-0 select-none">
      <img src={src} alt={alt} draggable={false} className="size-full object-contain" />
    </picture>
  )
}

function Caption({ source: { item, post, link } }: { source: ViewerSource }) {
  const title = displayedPostTitle(post.title)
  const openPost = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return
    event.preventDefault()
    link?.onPost(item.post_id)
  }
  return (
    <div className="min-w-0 flex-1 text-[14px] leading-5 font-medium">
      {link ? (
        <a
          href={link.href}
          onClick={openPost}
          className="flex w-fit max-w-full items-center gap-1 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className="truncate">{title}</span>
          <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
        </a>
      ) : (
        <p className="truncate">{title}</p>
      )}
      <div className="truncate text-[12px] leading-[18px] font-normal text-white/70">
        <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
        {item.removed && ' · Removed by the author'}
      </div>
    </div>
  )
}

function ViewerActions({
  source: { author, item },
  onOpen,
}: {
  source: ViewerSource
  onOpen: () => void
}) {
  const { actions, local } = useMediaFileActions(author, item, { onOpen })
  return (
    <FileActions
      actions={local ? actions : actions.filter((action) => action.id === 'download')}
      mode="media"
      label={displayFileName(fileNameOnDisk(item))}
    />
  )
}

function ViewerFavorite({
  source: { author, item, post },
  focusViewer,
}: {
  source: ViewerSource
  focusViewer: () => void
}) {
  const favorite = useFavorite(author, { ...post, id: item.post_id })
  return (
    <div className="flex max-w-48 flex-col items-center">
      <FavoriteButton
        favorite={post.favorite}
        pending={favorite.pending}
        onToggle={() => {
          // A disabled heart can lose keyboard focus while the mark is being saved.
          focusViewer()
          favorite.toggle()
        }}
        className="size-9 shrink-0 text-white/70 hover:bg-white/10"
      />
      {favorite.error && (
        <p role="alert" className="text-xs text-rose-200">
          {favorite.error}
        </p>
      )}
    </div>
  )
}

function ViewerStep({
  label,
  forward = false,
  onClick,
}: {
  label: string
  forward?: boolean
  onClick: () => void
}) {
  const Icon = forward ? ChevronRight : ChevronLeft
  const placement = forward ? 'right-2 md:right-4' : 'left-2 md:left-4'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`absolute top-1/2 row-start-2 row-end-3 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white outline-none backdrop-blur hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white ${placement}`}
    >
      <Icon aria-hidden="true" size={20} />
    </button>
  )
}
