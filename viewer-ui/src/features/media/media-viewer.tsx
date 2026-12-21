import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

import { ViewerDialog, ViewerPhoto } from '@/features/preview'
import type { MediaItem, MediaPage } from '@/library/model/api.gen'
import { mediaPath, mediaThumbnailPath } from '@/library/model/media-paths'
import { saveMediaPosition } from '@/library/playback/playback-mutations'
import { usePostPlayback, type SavePosition } from '@/library/playback/use-post-playback'

type MediaViewerProps = {
  author: string
  data: MediaPage
  openId: string | undefined
  active: boolean
  onShow: (id: string) => void
  onClose: () => void
  onRestoreFocus: (id: string) => Promise<boolean>
  postHref: (postId: string) => string
  onPost: (postId: string) => void
}

/** Fullscreen photos and videos follow the visible list's canonical order. */
export function MediaViewer({
  author,
  data,
  openId,
  active,
  onShow,
  onClose,
  onRestoreFocus,
  postHref,
  onPost,
}: MediaViewerProps) {
  const items = data.items.filter((item) => item.kind === 'images' || item.kind === 'videos')
  const index = items.findIndex((item) => item.id === openId)
  const item = items[index]
  const post = item && data.posts[item.post_id]
  const previous = items[index - 1]
  const next = items[index + 1]
  const lastShown = useRef<string | undefined>(undefined)
  const latest = useRef({ active, onRestoreFocus })
  useLayoutEffect(() => {
    latest.current = { active, onRestoreFocus }
    if (active && item) lastShown.current = item.id
  }, [active, item, onRestoreFocus])
  const previousImage = previous?.kind === 'images' ? mediaPath(author, previous.path) : undefined
  const nextImage = next?.kind === 'images' ? mediaPath(author, next.path) : undefined
  const shownId = item?.id
  useEffect(() => {
    if (!active || !shownId) return
    for (const path of [previousImage, nextImage]) {
      if (path) new Image().src = path
    }
  }, [active, shownId, previousImage, nextImage])

  return (
    <ViewerDialog
      kind="media"
      open={active && Boolean(item && post)}
      index={index}
      total={items.length}
      source={
        item && post
          ? { author, item, post, link: { href: postHref(item.post_id), onPost } }
          : undefined
      }
      previous={previous && (() => onShow(previous.id))}
      next={next && (() => onShow(next.id))}
      onClose={onClose}
      onRestoreFocus={() => {
        const id = lastShown.current
        if (latest.current.active && id) void latest.current.onRestoreFocus(id).catch(() => false)
      }}
    >
      {item &&
        post &&
        (item.kind === 'videos' ? (
          <MediaVideo key={item.id} author={author} item={item} />
        ) : (
          <ViewerPhoto
            key={item.id}
            src={mediaPath(author, item.path)}
            alt={item.title?.trim() || post.title.trim() || 'Saved image'}
          />
        ))}
    </ViewerDialog>
  )
}

/** Fullscreen uses the same resume and queued-save contract as post players. */
function MediaVideo({ author, item }: { author: string; item: MediaItem }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const client = useQueryClient()
  const savePosition = useCallback<SavePosition>(
    async (media, position, options) => {
      await saveMediaPosition(client, author, item.post_id, media, position, options.keepalive)
    },
    [client, author, item.post_id],
  )
  usePostPlayback({
    rootRef,
    author,
    postId: item.post_id,
    html: item.id,
    media: [item],
    savePosition,
  })
  useEffect(() => {
    void video.current?.play().catch(() => {})
  }, [])
  return (
    <div ref={rootRef} className="media-viewer-player contents">
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- Saved video records do not contain caption tracks. */}
      <video
        ref={video}
        src={mediaPath(author, item.path)}
        poster={mediaThumbnailPath(author, item) ?? undefined}
        controls
        playsInline
        preload="metadata"
        aria-label={item.title?.trim() || item.filename?.trim() || 'Saved video'}
        className="row-start-2 min-h-0 max-h-full max-w-full rounded-lg bg-black object-contain"
      />
    </div>
  )
}
