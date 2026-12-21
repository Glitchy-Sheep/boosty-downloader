import { useEffect, useLayoutEffect, useRef } from 'react'

import { ViewerDialog, ViewerPhoto } from '@/features/preview'
import type { PostDetail } from '@/library/model/api.gen'
import { mediaPath } from '@/library/model/media-paths'
import { useTabActive } from '@/ui-kit/tab-activity'

export type PostImage = { src: string; alt: string; trigger: HTMLButtonElement }
export type PhotoSource = Pick<PostDetail, 'images' | 'title' | 'favorite' | 'access'>
type PostImageViewerProps = {
  author: string
  post: PhotoSource
  images: PostImage[]
  index: number | null
  onShow: (index: number) => void
  onClose: () => void
}

/** DOM order includes retained images, but only indexed local files have file actions. */
export function PostImageViewer({
  author,
  post,
  images,
  index,
  onShow,
  onClose,
}: PostImageViewerProps) {
  const active = useTabActive()
  const activity = useRef(active)
  useLayoutEffect(() => {
    activity.current = active
  }, [active])
  const image = index === null ? undefined : images[index]
  const lastTrigger = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (image && !wasOpen.current) lastTrigger.current = image.trigger
    wasOpen.current = Boolean(image)
  }, [image])
  const item =
    image &&
    post.images.find(
      (candidate) => new URL(mediaPath(author, candidate.path), location.origin).href === image.src,
    )
  return (
    <ViewerDialog
      kind="image"
      open={active && Boolean(image)}
      index={index ?? 0}
      total={images.length}
      source={item && { author, item, post }}
      fallback={image?.alt}
      previous={index !== null && index > 0 ? () => onShow(index - 1) : undefined}
      next={index !== null && index < images.length - 1 ? () => onShow(index + 1) : undefined}
      onClose={onClose}
      onRestoreFocus={() => {
        if (activity.current && lastTrigger.current?.isConnected) lastTrigger.current.focus()
      }}
    >
      {image && <ViewerPhoto key={image.src} src={image.src} alt={image.alt} />}
    </ViewerDialog>
  )
}
