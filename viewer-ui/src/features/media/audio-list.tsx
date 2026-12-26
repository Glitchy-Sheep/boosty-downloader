import { Link } from '@tanstack/react-router'
import { AudioLines, CircleCheck, Pause, Play } from 'lucide-react'

import { FileActions, FileContextMenu, useMediaFileActions } from '@/features/files'
import { mediaPost } from '@/features/media/model/media-layout'
import { MediaSection, REMOVED_MEDIA_LABEL } from '@/features/media/removed-media'
import { useMediaList, type MediaListProps } from '@/features/media/use-media-list'
import { usePlayerStore, useTrackControl } from '@/features/player'
import { useFavorite } from '@/library/marks/use-favorite'
import type { MediaItem, MediaPost } from '@/library/model/api.gen'
import { formatDate } from '@/library/model/dates'
import { displayFileName, fileNameOnDisk } from '@/library/model/file-presentation'
import { NO_FILTERS } from '@/library/model/filters'
import { postThumbnailPath } from '@/library/model/media-paths'
import { formatPlaybackTime } from '@/library/playback/playback-position'
import { FavoriteButton } from '@/library/ui/favorite-button'
import { MediaArtwork } from '@/library/ui/media-artwork'
import { cn } from '@/ui-kit/cn'

const AUDIO_ROW_HEIGHT = 96
const REMOVED_COVER =
  'opacity-35 motion-safe:transition-opacity group-hover/removed:opacity-100 group-focus-within/removed:opacity-100 group-has-[[aria-expanded=true]]/removed:opacity-100 group-data-[state=open]/removed:opacity-100'

export function AudioList(props: MediaListProps) {
  const { author, page, active } = props
  const list = useMediaList(props, AUDIO_ROW_HEIGHT)
  const store = usePlayerStore()
  return (
    <div
      data-audio-list=""
      inert={!active}
      className="relative w-full"
      style={{ height: list.height }}
    >
      {list.rows.map(({ key, start, row }) => {
        const style = { transform: `translateY(${start}px)` }
        if (row.kind !== 'item') return <MediaSection key={key} row={row} style={style} />
        return (
          <div
            key={key}
            data-media-id={row.item.id}
            className="absolute top-0 left-0 w-full pb-2"
            style={{ ...style, height: AUDIO_ROW_HEIGHT }}
          >
            <AudioCard
              author={author}
              item={row.item}
              post={mediaPost(page, row.item)}
              active={active}
              onStart={() => store.start(author, page, row.item.id)}
            />
          </div>
        )
      })}
    </div>
  )
}

type AudioCardProps = {
  author: string
  item: MediaItem
  post: MediaPost
  active: boolean
  onStart: () => void
}

function AudioCard({ author, item, post, active, onStart }: AudioCardProps) {
  const { current, playing, toggle } = useTrackControl(author, item.id, onStart)
  const store = usePlayerStore()
  const { actions, local } = useMediaFileActions(author, item, { onOpen: () => store.pause() })
  const visibleActions = local ? actions : actions.filter((action) => action.id === 'download')
  const fileLabel = displayFileName(fileNameOnDisk(item))
  const favorite = useFavorite(author, { ...post, id: item.post_id })
  const postTitle = post.title.trim()
  const title = item.title?.trim() || postTitle || 'Untitled track'
  const dimmed = item.removed && !playing
  const play = (): void => {
    if (active) toggle()
  }
  return (
    <FileContextMenu actions={actions} enabled={local} active={active} label={fileLabel}>
      <div
        data-playing={playing ? '' : undefined}
        data-removed={item.removed ? '' : undefined}
        className={cn(
          'group/removed flex h-full items-center gap-2 rounded-[10px] border bg-card px-[7px] sm:gap-3 sm:px-[11px]',
          current && 'border-primary bg-[linear-gradient(var(--primary-soft),var(--primary-soft))]',
        )}
      >
        <TrackPlayButton
          label={`${playing ? 'Pause' : 'Play'} ${title}${item.removed ? REMOVED_MEDIA_LABEL : ''}`}
          dimmed={dimmed}
          playing={playing}
          cover={post.cover_path && postThumbnailPath(author, item.post_id)}
          onPlay={play}
        />
        <TrackDetails
          author={author}
          item={item}
          title={title}
          postTitle={postTitle || 'Untitled post'}
          dimmed={dimmed}
          error={favorite.error}
        />
        <div className="flex shrink-0 flex-col items-end gap-1 text-[11px] text-muted-foreground tabular-nums">
          <span className="flex h-4 items-center gap-1">
            {item.finished && <CircleCheck className="size-3.5" aria-label="Played to the end" />}
            {item.duration_s !== null && formatPlaybackTime(item.duration_s)}
          </span>
          <div className="flex items-center gap-1">
            {post.access === 'open' && (
              <FavoriteButton
                favorite={post.favorite}
                pending={favorite.pending || !active}
                onToggle={favorite.toggle}
                className="relative size-7 [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-x-1 [@media(hover:none)]:before:-inset-y-2"
              />
            )}
            <FileActions actions={visibleActions} mode="menu" label={fileLabel} active={active} />
          </div>
        </div>
      </div>
    </FileContextMenu>
  )
}

type TrackPlayButtonProps = {
  label: string
  dimmed: boolean
  playing: boolean
  cover: string | null
  onPlay: () => void
}

function TrackPlayButton({ label, dimmed, playing, cover, onPlay }: TrackPlayButtonProps) {
  const coverOpacity = playing ? 'opacity-100' : 'opacity-70'
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={label}
      className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-[320px]:size-10 sm:size-14"
    >
      <span
        data-art=""
        className={cn(
          'absolute inset-0 grid place-items-center',
          dimmed ? REMOVED_COVER : coverOpacity,
        )}
      >
        <MediaArtwork src={cover} className="size-full object-cover">
          <AudioLines aria-hidden="true" className="size-5" />
        </MediaArtwork>
      </span>
      <span className="relative grid size-8 place-items-center rounded-full bg-primary text-primary-foreground shadow">
        {playing ? (
          <Pause aria-hidden="true" className="size-3.5" fill="currentColor" />
        ) : (
          <Play aria-hidden="true" className="size-3.5 translate-x-px" fill="currentColor" />
        )}
      </span>
    </button>
  )
}

type TrackDetailsProps = {
  author: string
  item: MediaItem
  title: string
  postTitle: string
  dimmed: boolean
  error: string | null
}

function TrackDetails({ author, item, title, postTitle, dimmed, error }: TrackDetailsProps) {
  return (
    <div className="min-w-0 flex-1">
      <div
        title={title}
        className={cn(
          'relative truncate text-[14px] font-medium',
          dimmed && 'text-muted-foreground',
        )}
      >
        {title}
        <span className="sr-only">{item.removed ? REMOVED_MEDIA_LABEL : ''}</span>
      </div>
      {item.artist && (
        <div className="truncate text-[12px] text-muted-foreground" title={item.artist}>
          {item.artist}
        </div>
      )}
      <div className="flex min-w-0 gap-1 text-[11px] text-muted-foreground">
        <Link
          to="/a/$author/p/$postId"
          params={{ author, postId: item.post_id }}
          search={NO_FILTERS}
          className="min-w-0 truncate hover:text-foreground"
          title={postTitle}
        >
          {postTitle}
        </Link>
        <span className="shrink-0 max-[320px]:sr-only">· {formatDate(item.created_at)}</span>
      </div>
      {error && (
        <p role="status" title={error} className="truncate text-[11px] text-destructive">
          {error}
        </p>
      )}
      <TrackProgress item={item} />
    </div>
  )
}

function TrackProgress({ item }: { item: MediaItem }) {
  const played = item.duration_s ? (item.position_s ?? 0) / item.duration_s : 0
  const progress = item.finished ? 1 : Math.min(1, Math.max(0, played))
  return (
    <div
      className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted"
      title={`${Math.round(progress * 100)}% played`}
    >
      <div
        className={cn(
          'h-full rounded-full',
          item.finished ? 'bg-muted-foreground/40' : 'bg-primary',
        )}
        style={{ width: `${progress * 100}%` }}
      />
    </div>
  )
}
