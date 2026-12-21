import { AudioLines, CircleCheck, Pause, Play } from 'lucide-react'
import { memo, type ReactNode } from 'react'

import { FileContextMenu, useMediaFileActions } from '@/features/files'
import { REMOVED_MEDIA_ART, REMOVED_MEDIA_LABEL } from '@/features/media/removed-media'
import { usePlayerStore, useTrackControl } from '@/features/player'
import { bindPhotoSurface } from '@/features/preview'
import type { MediaItem, MediaPost } from '@/library/model/api.gen'
import { displayFileName, fileNameOnDisk } from '@/library/model/file-presentation'
import { mediaPath, mediaThumbnailPath, postThumbnailPath } from '@/library/model/media-paths'
import { formatPlaybackTime } from '@/library/playback/playback-position'
import { MediaArtwork } from '@/library/ui/media-artwork'
import { cn } from '@/ui-kit/cn'

type MediaTileProps = {
  author: string
  item: MediaItem
  post: MediaPost
  active: boolean
  onOpen: (id: string) => void
  favorite: ReactNode
}

function titleOf(item: MediaItem, post: MediaPost): string {
  if (item.kind === 'audio' && item.title?.trim()) return item.title
  return post.title.trim() ? post.title : 'Untitled post'
}

function progressOf(item: MediaItem): number {
  if (!item.position_s || !item.duration_s) return 0
  return Math.min(1, Math.max(0, item.position_s / item.duration_s))
}

/** The open action and the favorite control are separate keyboard targets. */
export const MediaTile = memo(function MediaTile({
  author,
  item,
  post,
  active,
  onOpen,
  favorite,
}: MediaTileProps) {
  const track = item.kind === 'audio'
  const player = usePlayerStore()
  const { playing, toggle } = useTrackControl(author, item.id, () => onOpen(item.id))
  const { actions, local } = useMediaFileActions(author, item, {
    onOpen: () => {
      if (track) player.pause()
    },
  })
  const art = track
    ? post.cover_path && postThumbnailPath(author, item.post_id)
    : mediaThumbnailPath(author, item)
  const title = titleOf(item, post)
  const action = track ? (playing ? 'Pause' : 'Play') : 'Open'
  const TrackIcon = playing ? Pause : AudioLines
  const label = `${action} ${title}${item.removed ? REMOVED_MEDIA_LABEL : ''}`
  const progress = progressOf(item)

  return (
    <FileContextMenu
      actions={actions}
      enabled={local}
      active={active}
      label={displayFileName(fileNameOnDisk(item))}
    >
      <div
        data-media-tile={item.id}
        data-removed={item.removed ? '' : undefined}
        className="group/tile group/removed relative aspect-square"
      >
        <button
          type="button"
          data-media-id={item.id}
          onClick={() => {
            if (!active) return
            if (track) toggle()
            else onOpen(item.id)
          }}
          aria-label={label}
          tabIndex={active ? 0 : -1}
          className={cn(
            'relative block size-full overflow-hidden outline-none focus-visible:z-10 focus-visible:ring-3 focus-visible:ring-ring',
            track ? 'bg-slate-900' : 'bg-muted',
          )}
        >
          <span
            data-art=""
            ref={item.kind === 'images' ? bindPhotoSurface : undefined}
            className={cn('absolute inset-0', item.removed && REMOVED_MEDIA_ART)}
          >
            <MediaArtwork
              src={art}
              original={
                item.kind === 'images' && item.thumb_path ? mediaPath(author, item.path) : undefined
              }
              className={cn(
                'size-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover/tile:scale-[1.04]',
                track && 'opacity-40',
              )}
            >
              <span className="block size-full bg-linear-to-br from-slate-600 to-slate-800" />
            </MediaArtwork>
          </span>
          {item.kind === 'videos' && <VideoOverlay item={item} />}
          {track && (
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-white max-sm:gap-1 max-[384px]:px-1">
              <TrackIcon aria-hidden="true" className="size-7 drop-shadow max-[384px]:size-5" />
              <span
                data-audio-title=""
                className="line-clamp-2 text-[12px] leading-tight font-medium wrap-anywhere drop-shadow max-[384px]:line-clamp-1 max-[384px]:text-[11px]"
              >
                {title}
              </span>
              {item.duration_s !== null && <Duration seconds={item.duration_s} />}
            </span>
          )}
          {progress > 0 && !item.finished && (
            <span
              data-playback-progress=""
              className="absolute inset-x-0 bottom-0 h-1 bg-black/40"
              title={`${Math.round(progress * 100)}% played`}
            >
              <span className="block h-full bg-primary" style={{ width: `${progress * 100}%` }} />
            </span>
          )}
          {item.finished && (
            <span
              className="absolute top-1.5 left-1.5 rounded-full bg-black/55 text-white"
              title="Played to the end"
            >
              <CircleCheck aria-hidden="true" className="size-4" />
            </span>
          )}
          {!track && (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/90 via-black/70 to-transparent px-2 pt-6 pb-2 text-left text-[12px] leading-tight font-medium text-white opacity-0 motion-safe:transition-opacity group-hover/tile:opacity-100 group-focus-within/tile:opacity-100">
              <span className="line-clamp-2">{title}</span>
            </span>
          )}
        </button>
        <div
          className={cn(
            'absolute top-1.5 right-1.5 z-10',
            !post.favorite &&
              'pointer-events-none opacity-0 group-hover/tile:pointer-events-auto group-hover/tile:opacity-100 group-focus-within/tile:pointer-events-auto group-focus-within/tile:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100',
          )}
        >
          {favorite}
        </div>
      </div>
    </FileContextMenu>
  )
})

function VideoOverlay({ item }: { item: MediaItem }) {
  return (
    <>
      <span className="absolute inset-0 grid place-items-center">
        <span className="grid size-10 place-items-center rounded-full bg-black/45 text-white motion-safe:transition-transform motion-safe:group-hover/tile:scale-110">
          <Play aria-hidden="true" className="size-4 translate-x-px" fill="currentColor" />
        </span>
      </span>
      {item.duration_s !== null && (
        <Duration
          seconds={item.duration_s}
          className="motion-safe:transition-opacity group-hover/tile:opacity-0 group-focus-within/tile:opacity-0"
        />
      )}
    </>
  )
}

function Duration({ seconds, className }: { seconds: number; className?: string }) {
  return (
    <span
      data-duration=""
      className={cn(
        'absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11.5px] font-medium text-white tabular-nums max-sm:leading-[14px] max-[384px]:bottom-1 max-[384px]:left-1',
        className,
      )}
    >
      {formatPlaybackTime(seconds)}
    </span>
  )
}
