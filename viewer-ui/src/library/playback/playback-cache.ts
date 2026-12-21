import type { QueryClient } from '@tanstack/react-query'

import { postQuery } from '@/library/data/queries'
import type { MediaItem, MediaPage, PostDetail } from '@/library/model/api.gen'

/** A position response cannot replace the body, other marks or the media inventory. */
export function acceptPosition(
  client: QueryClient,
  author: string,
  postId: string,
  saved: MediaItem,
  previousFinished: boolean | undefined,
): void {
  let finishedChanged = previousFinished === undefined || previousFinished !== saved.finished
  const patch = (items: MediaItem[]): MediaItem[] | undefined => {
    const index = items.findIndex((item) => item.id === saved.id && item.post_id === postId)
    const item = items[index]
    if (!item) return
    finishedChanged ||= item.finished !== saved.finished
    return items.with(index, {
      ...item,
      position_s: saved.position_s,
      duration_s: saved.duration_s,
      finished: saved.finished,
    })
  }
  // Only a full response can refresh the inventory timestamp or clear an invalidation.
  const cache = client.getQueryCache()
  const detail = cache.find<PostDetail>({ queryKey: postQuery(author, postId).queryKey })
  const post = detail?.state.data
  const media = post && patch(post.media)
  if (media) detail.setState({ data: { ...post, media } })
  for (const query of cache.findAll({ queryKey: ['media', author] })) {
    const page = query.state.data as MediaPage | undefined
    const items = page && patch(page.items)
    if (items) query.setState({ data: { ...page, items } })
  }
  if (finishedChanged) {
    void client.invalidateQueries({ queryKey: ['media', author] })
    void client.invalidateQueries({ queryKey: ['facets', author, 'media'] })
  }
}
