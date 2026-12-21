import {
  AudioLines,
  FileText,
  Film,
  ImageIcon,
  Lock,
  Paperclip,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'

import type { MediaCounts, PostRow } from '@/library/model/api.gen'
import { postThumbnailPath } from '@/library/model/media-paths'
import { cn } from '@/ui-kit/cn'

function coverArt(counts: MediaCounts): { icon: LucideIcon; color: string } {
  if (counts.videos > 0) return { icon: Film, color: 'var(--video)' }
  if (counts.audio > 0) return { icon: AudioLines, color: 'var(--audio)' }
  if (counts.images > 0) return { icon: ImageIcon, color: 'var(--photo)' }
  if (counts.files > 0) return { icon: Paperclip, color: 'var(--files)' }
  return { icon: FileText, color: 'var(--primary)' }
}

type ThumbnailProps = { author: string; post: PostRow; className?: string | undefined }

/** The thumbnail endpoint selects a saved image, preview or locked teaser. */
export function PostThumbnail({ author, post, className }: ThumbnailProps) {
  const source = postThumbnailPath(author, post.id)
  return <ThumbnailImage key={source} source={source} post={post} className={className} />
}

function ThumbnailImage({
  source,
  post,
  className,
}: Omit<ThumbnailProps, 'author'> & { source: string }) {
  const [failed, setFailed] = useState(false)
  const locked = post.access === 'locked'
  // A retained thumbnail or locked teaser can outlive the indexed original.
  const hasArtwork =
    locked || post.cover_path !== null || post.counts.images > 0 || post.counts.videos > 0
  const { icon: Icon, color } = coverArt(post.counts)

  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative aspect-video shrink-0 overflow-hidden rounded-[6px] bg-muted after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/8 after:ring-inset',
        className ?? 'w-24',
      )}
    >
      <div
        className="grid size-full place-items-center"
        style={{ color, backgroundColor: 'color-mix(in srgb, currentColor 10%, var(--card))' }}
      >
        {!locked && <Icon aria-hidden="true" className="size-[19px]" strokeWidth={1.6} />}
      </div>
      {hasArtwork && !failed && (
        <img
          src={source}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="absolute inset-0 size-full object-cover"
        />
      )}
      {locked && (
        <div className="absolute inset-0 grid place-items-center bg-[#101319]/70 text-white">
          <Lock className="size-3.5" />
        </div>
      )}
    </div>
  )
}
