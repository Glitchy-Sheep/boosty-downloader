import { useEffect, useEffectEvent } from 'react'

import type {
  PostShortcutContext,
  PostShortcutTarget,
} from '@/features/timeline/post-shortcut-context'
import { acceptsPostShortcut, postShortcut } from '@/features/timeline/post-shortcuts'
import type { PostRow } from '@/library/model/api.gen'

type PostShortcutOptions = {
  readContext: () => PostShortcutContext | null
  onPost: (target: PostShortcutTarget) => void
  onSearch: () => void
  onSidebar?: (() => void) | undefined
  onSeen: (target: PostRow) => void
  onFavorite: (target: PostRow) => void
}

/** Read current navigation state for every key, including synchronous repeated presses. */
export function usePostShortcuts({
  readContext,
  onPost,
  onSearch,
  onSidebar,
  onSeen,
  onFavorite,
}: PostShortcutOptions): void {
  const handle = useEffectEvent((event: KeyboardEvent) => {
    const action = postShortcut(event.code)
    if (!action || !acceptsPostShortcut(event, document)) return
    const context = readContext()
    if (!context) return
    if (action === 'sidebar') {
      if (!onSidebar || event.repeat) return
      event.preventDefault()
      onSidebar()
      return
    }
    if (action === 'search') {
      event.preventDefault()
      onSearch()
      return
    }
    if (document.querySelector('[data-post-selecting]')) return
    if (action === 'seen' || action === 'favorite') {
      if (!context.row) return
      event.preventDefault()
      if (action === 'seen') onSeen(context.row)
      else onFavorite(context.row)
      return
    }
    const post = context.neighbours?.[action]
    if (!post) return
    event.preventDefault()
    onPost({ author: context.author, postId: post.id, filters: context.filters })
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => handle(event)
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
