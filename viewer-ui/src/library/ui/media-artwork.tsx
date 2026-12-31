import { useState, type ReactNode } from 'react'

type MediaArtworkProps = {
  src: string | null
  original?: string | undefined
  className?: string
  eager?: boolean
  children: ReactNode
}

/** A missing preview can be retried once with a distinct local photo. */
export function MediaArtwork({ src, original, eager, className, children }: MediaArtworkProps) {
  const [failure, setFailure] = useState<{ preview: string; fallback: string | undefined }>()
  if (!src) return children
  const url = failure?.preview === src ? failure.fallback : src
  if (!url) return children
  return (
    <img
      src={url}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      className={className}
      onError={() =>
        setFailure({ preview: src, fallback: url === original ? undefined : original })
      }
    />
  )
}
