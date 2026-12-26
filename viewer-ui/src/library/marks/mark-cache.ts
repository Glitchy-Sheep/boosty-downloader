import { hashKey, type QueryClient } from '@tanstack/react-query'

import { authorQuery, authorsQuery, postQuery } from '@/library/data/queries'
import {
  matchesMarkFilters,
  postListWithRows,
  postSummary,
  projectPostMarks,
  provenPostRow,
} from '@/library/marks/mark-projection'
import { pendingPostMarks } from '@/library/marks/mark-state'
import { cachedMediaPost, patchMediaMarks } from '@/library/marks/media-mark-cache'
import {
  applyMarkFields,
  applySourceMark,
  isPostUnread,
  postMarkChange,
  postMarkId,
  type PostMarkChange,
  type PostMarkContext,
  type PostMarkKind,
  type PostMarkMembership,
  type PostMarkRequest,
  type PostMarkTarget,
} from '@/library/marks/post-marks'
import type {
  Author,
  MarkResult,
  MediaPost,
  PostDetail,
  PostFilters,
  PostList,
  PostRow,
} from '@/library/model/api.gen'
import { comparePosts } from '@/library/model/post-neighbours'

type AuthorMarkDelta = { unseen: number; favorites: number }
export type AppliedPostMark = PostMarkContext & {
  delta: AuthorMarkDelta
}

export function createPostMarkRequest(
  client: QueryClient,
  author: string,
  source: PostRow,
  kind: PostMarkKind,
): PostMarkRequest {
  const memberships = new Map<string, PostMarkMembership>()
  for (const request of pendingPostMarks(client, author)) {
    if (request.postId !== source.id) continue
    for (const membership of request.memberships)
      memberships.set(hashKey(membership.key), membership)
  }
  for (const [key, list] of client.getQueriesData<PostList>({ queryKey: ['posts', author] })) {
    const row = list?.rows.find((post) => post.id === source.id)
    if (row) memberships.set(hashKey(key), { key, row })
  }
  return {
    author,
    postId: source.id,
    source: { kind: 'post', row: source },
    change: postMarkChange(source, kind),
    memberships: [...memberships.values()],
  }
}

function cachedPostRow(client: QueryClient, author: string, postId: string): PostRow | undefined {
  const detail = client.getQueryData(postQuery(author, postId).queryKey)
  if (detail) return projectPostMarks(client, author, detail)
  for (const [, list] of client.getQueriesData<PostList>({ queryKey: ['posts', author] })) {
    const row = list?.rows.find((item) => item.id === postId)
    if (row) return projectPostMarks(client, author, row)
  }
  const pending = pendingPostMarks(client, author).find((request) => request.postId === postId)
  return pending?.source.kind === 'post'
    ? projectPostMarks(client, author, pending.source.row)
    : undefined
}

/** The visible heart can be newer than another view's retained post after a sync. */
function withVisibleFavorite<T extends MediaPost>(
  source: T | undefined,
  target: PostMarkTarget,
): T | undefined {
  if (!source || typeof target === 'string') return source
  return { ...source, access: target.access, favorite: target.favorite }
}

export function cachedPostMarkRequest(
  client: QueryClient,
  author: string,
  target: PostMarkTarget,
  kind: PostMarkKind,
): PostMarkRequest | undefined {
  const postId = postMarkId(target)
  // A bulk update can refresh the timeline before the selected post is reloaded.
  const row =
    typeof target !== 'string' && 'updated' in target
      ? projectPostMarks(client, author, target)
      : withVisibleFavorite(cachedPostRow(client, author, postId), target)
  if (row)
    return row.access === 'open' ? createPostMarkRequest(client, author, row, kind) : undefined
  if (kind !== 'favorite') return undefined
  const post = withVisibleFavorite(cachedMediaPost(client, author, postId), target)
  if (!post || post.access === 'locked') return undefined
  return {
    author,
    postId,
    source: { kind: 'media', post },
    change: { kind: 'favorite', previous: post.favorite, next: !post.favorite },
    memberships: [],
  }
}

function changeAuthorCounts(client: QueryClient, author: string, delta: AuthorMarkDelta): void {
  const update = (value: Author): Author => ({
    ...value,
    unseen: Math.max(0, value.unseen + delta.unseen),
    favorites: Math.max(0, value.favorites + delta.favorites),
  })
  client.setQueryData(authorQuery(author).queryKey, (value) => value && update(value))
  client.setQueryData(authorsQuery().queryKey, (values) =>
    values?.map((value) => (value.name === author ? update(value) : value)),
  )
}

// A single mark cannot refresh the rest of the post or other rows in its list.
function patchDetail(
  client: QueryClient,
  request: PostMarkRequest,
  change: PostMarkChange,
  direction: 'next' | 'previous' = 'next',
): void {
  const detail = client.getQueryCache().find<PostDetail>({
    queryKey: postQuery(request.author, request.postId).queryKey,
  })
  if (detail?.state.data)
    detail.setState({ data: applyMarkFields(detail.state.data, change, direction) })
}

function patchRows(
  client: QueryClient,
  request: PostMarkRequest,
  update: (row: PostRow) => PostRow,
): void {
  for (const query of client.getQueryCache().findAll({ queryKey: ['posts', request.author] })) {
    const list = query.state.data as PostList | undefined
    if (!list) continue
    const filters = query.queryKey[2] as PostFilters
    const existing = list.rows.find((row) => row.id === request.postId)
    const proven = existing ?? provenPostRow(request, filters)
    if (!proven) continue
    const source = request.source.kind === 'post' ? request.source.row : proven
    const latest = cachedPostRow(client, request.author, request.postId) ?? source
    const next = update(existing ?? postSummary(proven, latest))
    const rows = list.rows.filter((row) => row.id !== request.postId)
    if (matchesMarkFilters(next, filters)) rows.push(next)
    rows.sort((left, right) => comparePosts(left, right, filters.order))
    query.setState({
      data: rows.length === list.rows.length ? { ...list, rows } : postListWithRows(rows),
    })
  }
}

export function applyPostMark(client: QueryClient, request: PostMarkRequest): AppliedPostMark {
  const { author, source, change } = request
  const unseenDelta =
    source.kind === 'post'
      ? Number(isPostUnread(applyMarkFields(source.row, change))) - Number(isPostUnread(source.row))
      : 0
  const delta = {
    unseen: unseenDelta,
    favorites: change.kind === 'favorite' ? Number(change.next) - Number(change.previous) : 0,
  }
  patchDetail(client, request, change)
  patchRows(client, request, (row) => applyMarkFields(row, change))
  patchMediaMarks(client, request, change)
  changeAuthorCounts(client, author, delta)
  return { phase: 'writing', delta }
}

function settlePostMark(
  client: QueryClient,
  request: PostMarkRequest,
  context: AppliedPostMark,
  change: PostMarkChange,
  direction: 'next' | 'previous' = 'next',
): void {
  context.phase = 'refreshing'
  request.source = applySourceMark(request.source, change, direction)
  // A sibling may need this field after both marks remove their only cached row.
  for (const pending of pendingPostMarks(client, request.author)) {
    if (pending.postId === request.postId)
      pending.source = applySourceMark(pending.source, change, direction)
  }
}

export function rollbackPostMark(
  client: QueryClient,
  request: PostMarkRequest,
  context: AppliedPostMark,
): void {
  const { author, change } = request
  settlePostMark(client, request, context, change, 'previous')
  patchDetail(client, request, change, 'previous')
  patchRows(client, request, (row) =>
    projectPostMarks(client, author, applyMarkFields(row, change, 'previous'), change.kind),
  )
  patchMediaMarks(client, request, change, 'previous')
  changeAuthorCounts(client, author, {
    unseen: -context.delta.unseen,
    favorites: -context.delta.favorites,
  })
}

export function acceptPostMark(
  client: QueryClient,
  request: PostMarkRequest,
  result: MarkResult,
  context: AppliedPostMark,
  updateCounts: boolean,
): void {
  const { author, change } = request
  const confirmed =
    change.kind === 'favorite'
      ? { ...change, next: result.post.favorite }
      : { ...change, next: { seen: result.post.seen, updated: result.post.updated } }
  settlePostMark(client, request, context, confirmed)
  patchDetail(client, request, confirmed)
  patchRows(client, request, (row) =>
    projectPostMarks(client, author, applyMarkFields(row, confirmed), change.kind),
  )
  patchMediaMarks(client, request, confirmed)
  if (!updateCounts) return
  const update = (value: Author): Author => ({
    ...value,
    unseen: result.author.unseen,
    favorites: result.author.favorites,
  })
  client.setQueryData(authorQuery(author).queryKey, (value) => value && update(value))
  client.setQueryData(authorsQuery().queryKey, (values) =>
    values?.map((value) => (value.name === author ? update(value) : value)),
  )
}
