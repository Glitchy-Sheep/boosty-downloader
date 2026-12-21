import { expect, test, vi } from 'vitest'

import { createQueryClient, mediaQuery, postQuery } from '@/library/data/queries'
import type { MediaItem } from '@/library/model/api.gen'
import { acceptPosition } from '@/library/playback/playback-cache'
import { savedMediaPage } from '@/test/media-fixtures'
import { savedPost, savedVideo } from '@/test/post-fixtures'

const audio: MediaItem = { ...savedVideo, id: 'song', kind: 'audio', file_type: 'audio' }

test('an audio save preserves a finished video exclusion in every inactive unseen list', async () => {
  const client = createQueryClient()
  const videos = mediaQuery('studio', { view: 'videos', unseen: 1 })
  const all = mediaQuery('studio', { unseen: 1 })
  const facets = ['facets', 'studio', 'media', 'unseen=1']
  const counts = { ...savedMediaPage.counts, all: 2, audio: 1 }
  client.setQueryData(videos.queryKey, savedMediaPage)
  client.setQueryData(all.queryKey, { ...savedMediaPage, items: [savedVideo, audio], counts })
  client.setQueryData(facets, { total_tags: 4 })
  const finished = { ...savedVideo, finished: true, position_s: 0 }
  acceptPosition(client, 'studio', savedPost.id, finished, false)
  const filtered = client.getQueryState(videos.queryKey)
  expect(filtered?.isInvalidated).toBe(true)

  acceptPosition(client, 'studio', savedPost.id, { ...audio, position_s: 45 }, false)

  expect(client.getQueryState(videos.queryKey)).toBe(filtered)
  expect(client.getQueryState(all.queryKey)?.isInvalidated).toBe(true)
  expect(client.getQueryData(all.queryKey)?.items[1]?.position_s).toBe(45)
  expect(client.getQueryState(facets)?.isInvalidated).toBe(true)
  const fresh = { ...savedMediaPage, items: [], counts: { ...counts, videos: 0, all: 1 } }
  const reload = vi.fn().mockResolvedValue(fresh)
  await expect(client.fetchQuery({ ...videos, queryFn: reload })).resolves.toEqual(fresh)
  expect(reload).toHaveBeenCalledOnce()
  client.clear()
})

test('partial playback updates preserve the age of the post and gallery and any pending marks', async () => {
  const client = createQueryClient()
  const post = postQuery('studio', savedPost.id).queryKey
  const page = mediaQuery('studio', {}).queryKey
  const stamp = { updatedAt: Date.now() - 29_000 }
  client.setQueryData(post, { ...savedPost, favorite: false }, stamp)
  client.setQueryData(page, savedMediaPage, stamp)
  await client.invalidateQueries({ queryKey: post })
  const saved = { ...savedVideo, position_s: 45 }

  acceptPosition(client, 'studio', savedPost.id, saved, false)

  expect(client.getQueryData(post)).toMatchObject({ favorite: false, media: [saved] })
  expect(client.getQueryData(page)?.items).toEqual([saved])
  expect(client.getQueryState(post)?.dataUpdatedAt).toBe(stamp.updatedAt)
  expect(client.getQueryState(post)?.isInvalidated).toBe(true)
  expect(client.getQueryState(page)?.dataUpdatedAt).toBe(stamp.updatedAt)
  client.clear()
})

test('a late position response cannot restore an attachment absent from the refreshed inventory', () => {
  const client = createQueryClient()
  const key = postQuery('studio', savedPost.id).queryKey
  const current = { ...savedPost, media: [{ ...savedVideo, id: 'replacement', position_s: 0 }] }
  client.setQueryData(key, current)
  const before = client.getQueryState(key)

  acceptPosition(
    client,
    'studio',
    savedPost.id,
    { ...savedVideo, position_s: 75, finished: true },
    savedVideo.finished,
  )

  expect(client.getQueryData(key)).toEqual(current)
  expect(client.getQueryState(key)).toBe(before)
  client.clear()
})

test('a position response changes only its own attachment in its author and post', () => {
  const client = createQueryClient()
  const key = postQuery('studio', savedPost.id).queryKey
  const otherKey = postQuery('another-author', savedPost.id).queryKey
  const sibling = { ...savedVideo, id: 'other-video', position_s: 12 }
  client.setQueryData(key, { ...savedPost, media: [savedVideo, sibling] })
  client.setQueryData(otherKey, savedPost)

  acceptPosition(
    client,
    'studio',
    savedPost.id,
    { ...savedVideo, position_s: 75 },
    savedVideo.finished,
  )

  expect(client.getQueryData(key)?.media).toEqual([{ ...savedVideo, position_s: 75 }, sibling])
  expect(client.getQueryData(otherKey)).toEqual(savedPost)
  client.clear()
})

test('Media playback preserves inventory, metadata and other authors while updating only playback fields', () => {
  const client = createQueryClient()
  const key = mediaQuery('studio', {}).queryKey
  const unseen = mediaQuery('studio', { unseen: 1 }).queryKey
  const otherAuthor = mediaQuery('another-author', {}).queryKey
  const sibling = { ...savedVideo, id: 'other', position_s: 10 }
  const current = { ...savedMediaPage, items: [savedVideo, sibling] }
  client.setQueryData(key, current)
  client.setQueryData(unseen, current)
  client.setQueryData(otherAuthor, current)
  acceptPosition(
    client,
    'studio',
    savedPost.id,
    {
      ...savedVideo,
      title: 'Unrelated old title',
      position_s: 75,
      duration_s: 95,
    },
    savedVideo.finished,
  )
  const expected = {
    ...current,
    items: [{ ...savedVideo, position_s: 75, duration_s: 95 }, sibling],
  }
  expect(client.getQueryData(key)).toEqual(expected)
  expect(client.getQueryData(unseen)).toEqual(expected)
  expect(client.getQueryData(otherAuthor)).toEqual(current)
  expect(client.getQueryState(unseen)?.isInvalidated).toBe(false)
  expect(client.getQueryData(postQuery('studio', savedPost.id).queryKey)).toBeUndefined()
  acceptPosition(
    client,
    'studio',
    savedPost.id,
    { ...savedVideo, position_s: 0, finished: true },
    savedVideo.finished,
  )
  expect(client.getQueryData(key)?.items[0]?.finished).toBe(true)
  expect(client.getQueryState(unseen)?.isInvalidated).toBe(true)
  client.clear()
})

test('late playback cannot add a missing Media item or change an item from another post', () => {
  const client = createQueryClient()
  const key = mediaQuery('studio', {}).queryKey
  const current = { ...savedMediaPage, items: [{ ...savedVideo, post_id: 'another-post' }] }
  client.setQueryData(key, current)
  acceptPosition(
    client,
    'studio',
    savedPost.id,
    { ...savedVideo, position_s: 80 },
    savedVideo.finished,
  )
  expect(client.getQueryData(key)).toEqual(current)
  expect(client.getQueryState(key)?.isInvalidated).toBe(false)
  client.clear()
})
