import { QueryClient, queryOptions, useQuery } from '@tanstack/react-query'

import {
  getAuthor,
  getAuthors,
  getFacets,
  getMedia,
  getOpener,
  getPost,
  getPosts,
  getTags,
} from '@/library/data/api'
import { readAfterWrites } from '@/library/data/mutation-reads'
import { markMutationKeys } from '@/library/marks/mark-keys'
import {
  projectAuthorMarks,
  projectPostList,
  projectPostMarks,
} from '@/library/marks/mark-projection'
import { projectMediaMarks } from '@/library/marks/media-mark-cache'
import { toPostFilters, type Filters } from '@/library/model/filters'
import { toMediaFilters, type MediaSearch } from '@/library/model/media-filters'
import { playbackMutationKeys } from '@/library/playback/playback-keys'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // The local viewer can remain reachable when the browser reports no internet.
      queries: {
        networkMode: 'always',
        refetchOnReconnect: true,
        staleTime: 30_000,
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: { networkMode: 'always' },
    },
  })
}

export function openerQuery(origin = window.location.origin) {
  return queryOptions({
    queryKey: ['opener', origin],
    // Capabilities belong to this app origin and survive development StrictMode remounts.
    queryFn: () => getOpener(),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

export function authorsQuery() {
  return queryOptions({
    queryKey: ['authors'],
    queryFn: async ({ signal, client }) =>
      (await readAfterWrites(client, [markMutationKeys.all], signal, () => getAuthors(signal))).map(
        (author) => projectAuthorMarks(client, author),
      ),
  })
}

export function authorQuery(author: string) {
  return queryOptions({
    queryKey: ['author', author],
    queryFn: async ({ signal, client }) =>
      projectAuthorMarks(
        client,
        await readAfterWrites(client, [markMutationKeys.author(author)], signal, () =>
          getAuthor(author, signal),
        ),
      ),
  })
}

export function postsQuery(author: string, filters: Filters) {
  return queryOptions({
    queryKey: ['posts', author, toPostFilters(filters)],
    queryFn: async ({ signal, client }) =>
      projectPostList(
        client,
        author,
        toPostFilters(filters),
        await readAfterWrites(client, [markMutationKeys.author(author)], signal, () =>
          getPosts(author, filters, signal),
        ),
      ),
  })
}

export function postQuery(author: string, postId: string) {
  return queryOptions({
    queryKey: ['post', author, postId],
    queryFn: async ({ signal, client }) =>
      projectPostMarks(
        client,
        author,
        await readAfterWrites(
          client,
          [
            markMutationKeys.post(author, postId),
            markMutationKeys.bulk(author),
            playbackMutationKeys.post(author, postId),
          ],
          signal,
          () => getPost(author, postId, signal),
        ),
      ),
  })
}

export function tagsQuery(author: string) {
  return queryOptions({
    queryKey: ['tags', author],
    queryFn: ({ signal }) => getTags(author, signal),
  })
}

export function facetsQuery(author: string, scope: 'post' | 'media', params: URLSearchParams) {
  const filters = new URLSearchParams(params)
  filters.delete('order')
  const query = filters.toString()
  return queryOptions({
    queryKey: ['facets', author, scope, query],
    queryFn: ({ signal, client }) =>
      readAfterWrites(
        client,
        [markMutationKeys.author(author), playbackMutationKeys.author(author)],
        signal,
        () => getFacets(author, scope, query, signal),
      ),
  })
}

export function mediaQuery(author: string, search: MediaSearch) {
  return queryOptions({
    queryKey: ['media', author, toMediaFilters(search)],
    queryFn: async ({ signal, client }) =>
      projectMediaMarks(
        client,
        author,
        await readAfterWrites(
          client,
          [markMutationKeys.author(author), playbackMutationKeys.author(author)],
          signal,
          () => getMedia(author, search, signal),
        ),
      ),
  })
}

export function usePostList(author: string, filters: Filters, active = true) {
  return useQuery({
    ...postsQuery(author, filters),
    subscribed: active,
    enabled: active,
    placeholderData: (previous, query) => (query?.queryKey[1] === author ? previous : undefined),
  })
}
