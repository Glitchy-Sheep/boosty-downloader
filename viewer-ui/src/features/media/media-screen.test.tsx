import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { MediaScreen } from '@/features/media/media-screen'
import { createPlayerStore, currentTrack, PlayerProvider } from '@/features/player/player'
import * as api from '@/library/data/api'
import { mediaQuery } from '@/library/data/queries'
import type { MediaItem, MediaPage } from '@/library/model/api.gen'
import type { MediaSearch } from '@/library/model/media-filters'
import { createFileActionsTestApp } from '@/test/file-actions'
import { deferred } from '@/test/playback-fixture'
import { savedPost, savedVideo } from '@/test/post-fixtures'
import { TabActive } from '@/ui-kit/tab-activity'

type Navigation = { search: MediaSearch | ((previous: MediaSearch) => MediaSearch) }
const navigate = vi.hoisted(() => vi.fn<(options: Navigation) => void>())
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/post">{children}</a>,
  useRouter: () => ({ navigate }),
}))

const track: MediaItem = {
  ...savedVideo,
  kind: 'audio',
  id: 'track',
  title: 'Track',
  path: 'post/track.mp3',
}
const file: MediaItem = {
  ...savedVideo,
  kind: 'files',
  id: 'file',
  file_type: 'pdf',
  path: 'post/notes.pdf',
}

function page(items: MediaItem[]): MediaPage {
  return {
    items,
    missing: 0,
    posts: { [savedPost.id]: savedPost },
    counts: { all: 2, audio: 1, videos: 1, images: 0, files: 1 },
  }
}

function setup(initial: MediaSearch, items: MediaItem[]) {
  const { client, Wrapper } = createFileActionsTestApp()
  const store = createPlayerStore()
  client.setQueryData(mediaQuery('studio', initial).queryKey, page(items))
  const tree = (filters: MediaSearch, active = true) => (
    <Wrapper>
      <PlayerProvider store={store}>
        <TabActive value={active}>
          <MediaScreen author="studio" filters={filters} />
        </TabActive>
      </PlayerProvider>
    </Wrapper>
  )
  const view = render(tree(initial))
  return {
    client,
    store,
    container: view.container,
    show: (filters: MediaSearch, active = true) => view.rerender(tree(filters, active)),
  }
}

beforeEach(() => {
  navigate.mockClear()
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 400),
  )
})
afterEach(() => vi.restoreAllMocks())

test('an empty filtered view can clear every choice while retaining the latest sort order', () => {
  const filters: MediaSearch = { view: ['files', 'videos'], tag: ['one', 'two'], fav: 1, unseen: 1 }
  const { show } = setup(filters, [])
  expect(screen.getByText('No items match these filters.')).toBeVisible()
  expect(screen.getByText('0 items')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
  expect(navigate).toHaveBeenCalledOnce()
  const update = navigate.mock.calls[0]![0].search
  if (typeof update !== 'function') throw new Error('Expected a change to the current address')
  expect(update({ ...filters, open: 'missing', order: 'oldest' })).toStrictEqual({
    view: undefined,
    tag: undefined,
    unseen: undefined,
    fav: undefined,
    open: undefined,
    order: 'oldest',
  })
  show(filters, false)
  fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
  expect(navigate).toHaveBeenCalledOnce()
})

test('sorting by itself does not imply a removable filter on an empty library', () => {
  setup({ order: 'oldest' }, [])
  expect(screen.getByText('No downloaded media in this view.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Reset filters' })).not.toBeInTheDocument()
})

test('untitled posts remain accessible from audio and file links', async () => {
  const { client, show } = setup({}, [])
  const post = { ...savedPost, title: '  ' }
  for (const [view, item] of [
    ['files', file],
    ['audio', { ...track, title: null }],
  ] as const) {
    client.setQueryData(mediaQuery('studio', { view }).queryKey, {
      ...page([item]),
      posts: { [post.id]: post },
    })
    show({ view })
    expect(await screen.findByRole('link', { name: 'Untitled post' })).toBeVisible()
  }
  expect(screen.getByRole('button', { name: 'Play Untitled track' })).toBeVisible()
})

test('a change to another layout cannot expose stale rows under the new controls', async () => {
  const { client, container, show } = setup({ view: 'files' }, [file])
  expect(await screen.findByRole('img', { name: 'PDF' })).toBeVisible()
  const pending = deferred()
  vi.spyOn(api, 'getMedia').mockImplementation(async () => {
    await pending.promise
    return page([track])
  })
  show({ view: ['audio'] })
  expect(screen.getByText('Loading media...')).toBeVisible()
  expect(container.querySelector('[data-file-list], [data-audio-list], [data-media-id]')).toBeNull()
  show({ view: ['audio'] }, false)
  expect(container.querySelector('[data-file-list], [data-audio-list], [data-media-id]')).toBeNull()
  show({ view: ['audio'] })
  pending.resolve()
  await screen.findByRole('button', { name: 'Play Track' })
  expect(container.querySelector('[data-audio-list]')).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'PDF' })).not.toBeInTheDocument()
  client.setQueryData(mediaQuery('studio', { view: ['files'] }).queryKey, page([file]))
  show({ view: ['files'] })
  await screen.findByRole('img', { name: 'PDF' })
  expect(container.querySelector('[data-file-list]')).toBeInTheDocument()
})

test('switching directly from a scrolled file list to a cached grid starts at the top', async () => {
  const { client, container, show } = setup({ view: 'files' }, [file])
  await screen.findByRole('img', { name: 'PDF' })
  const scroller = container.querySelector<HTMLElement>('[data-media-scroller]')!
  Object.defineProperty(scroller, 'scrollTo', {
    value: ({ top }: ScrollToOptions) => {
      scroller.scrollTop = top ?? scroller.scrollTop
    },
  })
  scroller.scrollTop = 320
  fireEvent.scroll(scroller)
  client.setQueryData(mediaQuery('studio', {}).queryKey, page([savedVideo]))
  show({})
  await screen.findByRole('button', { name: 'Open Saved post' })
  expect(scroller.scrollTop).toBe(0)
})

test('mark invalidation waits until the filtered viewer closes, but not for invalid IDs', async () => {
  const filters = { fav: 1, open: savedVideo.id } as const
  const { client, show } = setup(filters, [{ ...savedVideo, kind: 'images' }])
  const getMedia = vi.spyOn(api, 'getMedia').mockResolvedValue(page([]))
  const invalidate = () => client.invalidateQueries({ queryKey: ['media', 'studio'] })
  await act(invalidate)
  expect(getMedia).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog')).toBeVisible()
  show({ fav: 1 })
  await screen.findByText('No items match these filters.')
  expect(getMedia).toHaveBeenCalledOnce()
  show({ fav: 1, open: 'missing' })
  await act(invalidate)
  expect(getMedia).toHaveBeenCalledTimes(2)
})

test('the grid pauses and resumes a track without replacing the original queue', async () => {
  const second = { ...track, id: 'later', title: 'Later' }
  const { store, client, show } = setup({}, [track, second])
  const element = document.createElement('audio')
  const paused = vi.spyOn(element, 'paused', 'get').mockReturnValue(false)
  const pause = vi.spyOn(element, 'pause').mockImplementation(() => {})
  const play = vi.spyOn(element, 'play').mockResolvedValue()
  fireEvent.click(await screen.findByRole('button', { name: 'Play Track' }))
  store.attach(element)
  act(() => store.setPlaying(true))
  const queue = store.getSnapshot()?.queue
  const filter = { tag: 'first' }
  client.setQueryData(mediaQuery('studio', filter).queryKey, page([track]))
  show(filter)
  fireEvent.click(await screen.findByRole('button', { name: 'Pause Track' }))
  expect(pause).toHaveBeenCalledOnce()
  act(() => store.setPlaying(false))
  paused.mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Play Track' }))
  expect(play).toHaveBeenCalledOnce()
  expect(store.getSnapshot()?.queue).toBe(queue)
  expect(queue).toEqual([track, second])
  expect(navigate).not.toHaveBeenCalled()
})

test('a mixed selection plays the filtered audio queue and never opens a file in fullscreen', async () => {
  const filters: MediaSearch = { view: ['audio', 'files', 'videos'], tag: 'media' }
  const { store, container, show } = setup(filters, [track, file, savedVideo])
  await screen.findByRole('img', { name: 'PDF' })
  expect(container.querySelector('[data-media-grid]')).toBeInTheDocument()
  expect(screen.getByText('3 items')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Play Track' }))
  expect(currentTrack(store.getSnapshot())).toEqual(track)
  expect(store.getSnapshot()?.queue).toEqual([track])
  expect(navigate).not.toHaveBeenCalled()
  show({ ...filters, open: file.id })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Open Saved post' }))
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { ...filters, open: savedVideo.id } }),
    ),
  )
})
