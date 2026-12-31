import type { QueryClient } from '@tanstack/react-query'

import { markMutationKeys } from '@/library/marks/mark-keys'
import type { PostMarkContext, PostMarkRequest } from '@/library/marks/post-marks'
import type { PostRow } from '@/library/model/api.gen'

/** A mark can remove the filtered row before its post loads. Keep it through the refresh. */
export function pendingPostRow(
  client: QueryClient,
  author: string,
  postId: string,
): PostRow | undefined {
  const mutation = client.getMutationCache().find({
    mutationKey: markMutationKeys.post(author, postId),
    exact: false,
    status: 'pending',
  })
  const request = mutation?.state.variables as PostMarkRequest | undefined
  return request?.source.kind === 'post' ? request.source.row : undefined
}

/** The single-mark key namespace contains only these typed mutation requests. */
export function pendingPostMarks(client: QueryClient, author: string): PostMarkRequest[] {
  return client
    .getMutationCache()
    .findAll({
      mutationKey: markMutationKeys.singles(author),
      status: 'pending',
    })
    .flatMap((mutation) => {
      const context = mutation.state.context as PostMarkContext | undefined
      const request = mutation.state.variables as PostMarkRequest | undefined
      return request && context?.phase !== 'refreshing' ? [request] : []
    })
}
