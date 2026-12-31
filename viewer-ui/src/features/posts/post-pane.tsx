import { useLayoutEffect, useRef, type ReactNode } from 'react'

type PostPaneProps = {
  author: string
  postId: string | undefined
  children: ReactNode
  empty?: ReactNode
  onPlayback?: (postId: string | undefined) => void
}

/** Keep the reader's scroll offset while responsive content changes its shape. */
export function PostPane({ author, postId, children, empty, onPlayback }: PostPaneProps) {
  const ref = useRef<HTMLElement>(null)
  const hidden = Boolean(empty)
  const savedOffset = useRef(0)
  useLayoutEffect(() => {
    savedOffset.current = 0
    ref.current!.scrollTop = 0
  }, [author, postId])
  useLayoutEffect(() => {
    const pane = ref.current!
    pane.scrollTop = hidden ? 0 : savedOffset.current
  }, [hidden])
  useLayoutEffect(() => {
    const pane = ref.current!
    const track = () => {
      const playing = [...pane.querySelectorAll<HTMLMediaElement>('audio, video')].some(
        (item) => !item.paused,
      )
      onPlayback?.(playing ? postId : undefined)
    }
    track()
    pane.addEventListener('play', track, true)
    pane.addEventListener('pause', track, true)
    return () => {
      pane.removeEventListener('play', track, true)
      pane.removeEventListener('pause', track, true)
    }
  }, [author, postId, onPlayback])
  return (
    <section
      ref={ref}
      data-post-pane=""
      onScroll={(event) => {
        if (!hidden) savedOffset.current = event.currentTarget.scrollTop
      }}
      aria-label="Selected post"
      className="@container/main h-full min-h-0 min-w-0 overflow-y-auto [overflow-anchor:none]"
    >
      {empty}
      <div hidden={hidden} inert={hidden} data-reader-content="">
        {children}
      </div>
    </section>
  )
}
