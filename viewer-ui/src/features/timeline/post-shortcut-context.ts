import type { Query, QueryClient } from '@tanstack/react-query'

import { postQuery, postsQuery } from '@/library/data/queries'
import { pendingPostRow } from '@/library/marks/mark-state'
import type { PostDetail, PostRow } from '@/library/model/api.gen'
import type { Filters } from '@/library/model/filters'
import { readPostAddress, type PostAddress, type PostLocation } from '@/library/model/post-address'
import { postNeighbours, type PostNeighbours } from '@/library/model/post-neighbours'

export type PostShortcutContext = PostAddress & {
  row: PostRow | null
  neighbours: PostNeighbours | null
}
export type PostShortcutTarget = { author: string; postId: string; filters: Filters }

/** A retained detail from a previous visit must not override a refreshed list. */
function latestMarks(
  row: PostRow | undefined,
  listTime: number,
  detail: Query<PostDetail> | undefined,
): PostRow | null {
  if (detail?.state.status !== 'success' || detail.state.isInvalidated) return row ?? null
  if (row && (!detail.isActive() || detail.state.dataUpdatedAt <= listTime)) return row
  return detail.state.data ?? null
}

/** Resolve each press against the latest address and its exact filtered list. */
export function readPostShortcutContext(
  client: QueryClient,
  location: PostLocation,
  activeAuthor: string,
): PostShortcutContext | null {
  const address = readPostAddress(location)
  if (!address || address.author !== activeAuthor) return null
  const context: PostShortcutContext = { ...address, row: null, neighbours: null }
  if (!address.postId) return context
  const list = client.getQueryState(postsQuery(address.author, address.filters).queryKey)
  const detail = client.getQueryCache().find<PostDetail>({
    queryKey: postQuery(address.author, address.postId).queryKey,
  })
  const rows = list?.status === 'success' ? list.data?.rows : undefined
  const row = rows?.find((post) => post.id === address.postId)
  const current = row ?? detail?.state.data
  if (rows && current) context.neighbours = postNeighbours(rows, current, address.filters.order)

  // An invalidated list can still guide navigation but cannot tell us which mark to send.
  const selected =
    row && !list?.isInvalidated ? row : pendingPostRow(client, address.author, address.postId)
  context.row = latestMarks(selected, list?.dataUpdatedAt ?? 0, detail)
  return context
}
