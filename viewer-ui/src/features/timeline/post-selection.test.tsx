import { QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { Sidebar, type SidebarProps } from '@/features/timeline/sidebar'
import { createQueryClient, postQuery } from '@/library/data/queries'
import type { PostRow } from '@/library/model/api.gen'
import { savedAuthor, savedPost, savedRow } from '@/test/post-fixtures'
import { TabActive } from '@/ui-kit/tab-activity'

vi.mock('@/ui-kit/hooks/use-element-width', () => ({ useElementWidth: () => 360 }))

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(8000)
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions): void {
      this.scrollTop = options.top ?? this.scrollTop
      this.dispatchEvent(new Event('scroll'))
    },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
})

const rows: PostRow[] = [
  { ...savedRow, id: 'a', title: 'Unseen' },
  { ...savedRow, id: 'b', title: 'Locked', access: 'locked', favorite: false },
  { ...savedRow, id: 'c', title: 'Seen', seen: true },
  { ...savedRow, id: 'd', title: 'Edited', seen: true, updated: true },
  { ...savedRow, id: 'e', title: 'Another unseen' },
]

function setup(overrides: Partial<SidebarProps> = {}) {
  const client = createQueryClient()
  const props: SidebarProps = {
    author: savedAuthor,
    filters: {},
    posts: { rows, total: rows.length, months: [] },
    tags: [],
    currentId: 'a',
    loading: false,
    updating: false,
    error: null,
    onRetry: vi.fn(),
    onFilters: vi.fn(),
    onPost: vi.fn(),
    postHref: (id) => `#${id}`,
    ...overrides,
  }
  const element = (next: Partial<SidebarProps> = {}, active = true) => (
    <QueryClientProvider client={client}>
      <TabActive value={active}>
        <Sidebar {...props} {...next} />
      </TabActive>
    </QueryClientProvider>
  )
  const view = render(element())
  return { ...view, client, element, props }
}

function row(id: string) {
  return screen
    .getByLabelText('Post timeline')
    .querySelector<HTMLAnchorElement>(`[data-post-id="${id}"]`)!
}

function button(name: string) {
  return screen.getByRole('button', { name })
}

function menuItem(name: string) {
  return within(screen.getByRole('menu', { name: 'Selected posts' })).getByRole('menuitem', {
    name,
  })
}

function key(target: HTMLElement, key: string, shiftKey = false) {
  fireEvent.keyDown(target, { key, shiftKey })
}

function responseGate() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('enters manual selection without opening a post, toggles with Space and restores focus on Escape', () => {
  const { props } = setup()
  expect(screen.queryByRole('button', { name: 'Mark posts' })).not.toBeInTheDocument()
  fireEvent.click(button('Select'))
  expect(button('Clear selection')).toHaveFocus()
  expect(button('Mark posts')).toHaveTextContent('Mark all')
  expect(screen.getByText('0 selected')).toBeVisible()
  expect(row('a')).toHaveAttribute('aria-pressed', 'false')
  expect(row('b')).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(row('b'))
  expect(screen.getByText('0 selected')).toBeVisible()
  key(row('a'), ' ')
  expect(screen.getByText('1 selected')).toBeVisible()
  expect(row('a')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: 'Mark posts' })).not.toBeInTheDocument()
  fireEvent.click(row('a'))
  expect(button('Mark posts')).toBeEnabled()
  key(row('a'), 'Escape')
  expect(button('Select')).toHaveFocus()
  expect(row('a')).not.toHaveAttribute('aria-pressed')
  expect(props.onPost).not.toHaveBeenCalled()
})

test.each(['ctrlKey', 'metaKey'])(
  'supports noncontiguous selection with %s and a manual Shift anchor',
  (modifier) => {
    const { props } = setup()
    fireEvent.click(row('e'), { [modifier]: true })
    fireEvent.click(row('a'))
    fireEvent.click(row('d'), { shiftKey: true })
    expect(screen.getByText('3 selected')).toBeVisible()
    expect(row('b')).not.toHaveAttribute('aria-pressed')
    expect(row('c')).toHaveAttribute('aria-pressed', 'true')
    expect(row('e')).toHaveAttribute('aria-pressed', 'false')
    key(row('c'), 'Enter', true)
    expect(screen.getByText('2 selected')).toBeVisible()
    key(row('a'), ' ', true)
    expect(screen.getByText('1 selected')).toBeVisible()
    fireEvent.click(button('Clear selection'))
    expect(props.onPost).not.toHaveBeenCalled()
    expect(button('Select')).toHaveFocus()
  },
)

test('starts a reverse range at the reading position, then permits ordinary navigation', () => {
  const { props } = setup({ currentId: 'd' })
  fireEvent.click(row('a'), { shiftKey: true })
  expect(screen.getByText('3 selected')).toBeVisible()
  expect(row('a')).toHaveAttribute('aria-pressed', 'true')
  expect(row('d')).toHaveAttribute('aria-pressed', 'true')
  expect(row('b')).not.toHaveAttribute('aria-pressed')
  fireEvent.click(row('e'))
  expect(props.onPost).toHaveBeenCalledExactlyOnceWith('e')
  expect(button('Select')).toBeVisible()
})

test.each([undefined, 'not-in-results'])(
  'uses the clicked row as an anchor when the open post is absent (%s)',
  (currentId) => {
    setup({ currentId })
    key(row('d'), 'Enter', true)
    expect(screen.getByText('1 selected')).toBeVisible()
    key(row('a'), ' ', true)
    expect(screen.getByText('3 selected')).toBeVisible()
  },
)

test('includes virtualized rows between endpoints, skipping every locked post', () => {
  const posts: PostRow[] = Array.from({ length: 100 }, (_, index) => ({
    ...savedRow,
    id: String(index),
    access: index % 5 === 4 ? 'locked' : 'open',
  }))
  const { props } = setup({
    currentId: '0',
    posts: { rows: posts, months: [], total: posts.length },
  })
  expect(row('72')).toBeNull()
  fireEvent.scroll(screen.getByLabelText('Post timeline'), { target: { scrollTop: 5500 } })
  expect(row('0')).toBeNull()
  fireEvent.click(row('72'), { shiftKey: true })
  expect(screen.getByText('59 selected')).toBeVisible()
  expect(row('72')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.scroll(screen.getByLabelText('Post timeline'), { target: { scrollTop: 0 } })
  expect(row('0')).toHaveAttribute('aria-pressed', 'true')
  expect(row('4')).not.toHaveAttribute('aria-pressed')
  expect(props.onPost).not.toHaveBeenCalled()
})

test('navigates actions by keyboard, Escape closes only the menu and restores its opener', () => {
  setup()
  fireEvent.click(row('c'), { shiftKey: true })
  fireEvent.click(button('Actions'))
  const seen = menuItem('Mark as seen')
  const unseen = menuItem('Mark as unseen')
  expect(seen).toHaveFocus()
  key(seen, 'ArrowUp')
  expect(unseen).toHaveFocus()
  key(unseen, 'ArrowDown')
  expect(seen).toHaveFocus()
  key(seen, 'End')
  expect(unseen).toHaveFocus()
  key(unseen, 'Home')
  expect(seen).toHaveFocus()
  key(seen, 'Tab')
  expect(seen).toHaveFocus()
  key(seen, 'Escape')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(button('Actions')).toHaveFocus()
  expect(screen.getByText('2 selected')).toBeVisible()
  fireEvent.click(button('Actions'))
  fireEvent.click(button('Actions'))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

test('right-click applies to the selection or replaces it, and dismisses on outside input, scroll and resize', () => {
  const { props } = setup()
  vi.spyOn(screen.getByRole('complementary'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 580, 840),
  )
  fireEvent.click(row('d'), { shiftKey: true })
  const menuEvent = createEvent.contextMenu(row('c'), { clientX: 160, clientY: 400 })
  fireEvent(row('c'), menuEvent)
  expect(menuEvent.defaultPrevented).toBe(true)
  expect(screen.getByRole('menu')).toHaveStyle({ left: '160px', top: '400px' })
  expect(row('c')).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('3 selected')).toBeVisible()
  expect(menuItem('Mark as unseen')).toBeEnabled()
  const native = createEvent.contextMenu(menuItem('Mark as seen'))
  fireEvent(menuItem('Mark as seen'), native)
  expect(native.defaultPrevented).toBe(true)
  fireEvent.pointerDown(row('d'))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(row('c')).toHaveAttribute('aria-expanded', 'false')
  fireEvent.contextMenu(row('e'), { clientX: 570, clientY: 760 })
  expect(screen.getByRole('menu')).toHaveStyle({ left: '212px', top: '400px' })
  expect(screen.getByText('1 selected')).toBeVisible()
  expect(menuItem('Mark as unseen')).toBeDisabled()
  fireEvent.focusIn(screen.getByRole('textbox'))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  key(row('c'), 'ContextMenu')
  expect(menuItem('Mark as seen')).toBeDisabled()
  expect(menuItem('Mark as unseen')).toHaveFocus()
  fireEvent.scroll(screen.getByLabelText('Post timeline'))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  key(row('a'), 'F10', true)
  expect(menuItem('Mark as seen')).toBeEnabled()
  fireEvent.resize(window)
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(props.onPost).not.toHaveBeenCalled()
})

test('keeps selection while editing search, then cancels on filters, post or tab changes', () => {
  const { element, rerender } = setup()
  fireEvent.click(button('Select'))
  key(screen.getByRole('textbox'), 'Escape')
  expect(button('Clear selection')).toBeVisible()
  rerender(element({ filters: { q: 'archive' } }))
  expect(button('Select')).toBeVisible()
  fireEvent.click(row('c'), { shiftKey: true })
  rerender(element({ filters: { q: 'archive' }, currentId: 'e' }))
  expect(button('Select')).toBeVisible()
  fireEvent.click(row('c'), { ctrlKey: true })
  rerender(element({ filters: { q: 'archive' }, currentId: 'e' }, false))
  expect(screen.getByRole('button', { name: 'Select' })).toBeVisible()
})

test('does not offer manual selection for locked lists or pending results', () => {
  vi.useFakeTimers()
  const { rerender, element } = setup({
    currentId: 'b',
    posts: { rows: rows.filter((post) => post.access === 'locked'), months: [], total: 1 },
  })
  expect(button('Select')).toBeDisabled()
  fireEvent.contextMenu(row('b'))
  expect(screen.getByText('Locked posts cannot be marked.')).toBeVisible()
  act(() => {
    vi.advanceTimersByTime(3100)
  })
  expect(screen.queryByText('Locked posts cannot be marked.')).not.toBeInTheDocument()
  fireEvent.click(row('b'), { shiftKey: true })
  expect(screen.getByText('Locked posts cannot be marked.')).toBeVisible()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  rerender(element({ updating: true, posts: { rows, months: [], total: rows.length } }))
  fireEvent.contextMenu(row('a'))
  key(row('a'), 'ContextMenu')
  expect(button('Select')).toBeDisabled()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

test('a stale row cannot navigate or extend a manual selection until the list is fresh', () => {
  const { element, props, rerender } = setup()
  fireEvent.click(button('Select'))
  fireEvent.click(row('a'))
  rerender(element({ updating: true }))
  fireEvent.click(row('c'))
  expect(screen.getByText('1 selected')).toBeVisible()
  expect(button('Actions')).toBeDisabled()
  expect(props.onPost).not.toHaveBeenCalled()
  rerender(element())
  fireEvent.click(row('c'))
  expect(screen.getByText('2 selected')).toBeVisible()
  expect(button('Actions')).toBeEnabled()
})

test('writes only changed IDs, reports the server count, then restores using its one-use token', async () => {
  const apply = responseGate()
  const undo = responseGate()
  const request = vi.fn().mockReturnValueOnce(apply.promise).mockReturnValueOnce(undo.promise)
  vi.stubGlobal('fetch', request)
  const { props } = setup()
  fireEvent.click(row('e'), { shiftKey: true })
  fireEvent.click(button('Actions'))
  fireEvent.click(menuItem('Mark as seen'))
  expect(await screen.findByText('Marking posts...')).toBeVisible()
  expect(request).toHaveBeenCalledExactlyOnceWith(
    '/api/authors/studio/marks/selection',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ post_ids: ['a', 'd', 'e'], seen: true }),
    }),
  )
  expect(button('Actions')).toBeDisabled()
  fireEvent.contextMenu(row('c'))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  apply.resolve(Response.json({ count: 2, undo: 'saved-token' }))
  expect(await screen.findByText('2 posts marked as seen')).toBeVisible()
  expect(button('Undo')).toHaveFocus()
  expect(button('Select')).toBeVisible()
  fireEvent.contextMenu(row('b'))
  expect(button('Undo')).toBeVisible()
  fireEvent.click(button('Undo'))
  expect(await screen.findByText('Restoring marks...')).toBeVisible()
  expect(request).toHaveBeenLastCalledWith(
    '/api/authors/studio/marks/undo',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ undo: 'saved-token' }) }),
  )
  undo.resolve(Response.json({ count: 2 }))
  expect(await screen.findByText('Restored marks for 2 posts')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  expect(row('a')).toHaveFocus()
  expect(props.onPost).not.toHaveBeenCalled()
})

function undoFailure(code: string): Response {
  return Response.json({ error: { code, message: 'Cannot restore marks.' } }, { status: 409 })
}

test('a selection without changes keeps Undo for the last changed selection and its focus target', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'first-token' }))
    .mockResolvedValueOnce(Response.json({ count: 0, undo: null }))
    .mockResolvedValueOnce(Response.json({ count: 1 }))
  vi.stubGlobal('fetch', request)
  const { element, rerender } = setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByRole('button', { name: 'Undo' })
  fireEvent.contextMenu(row('e'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('No changes. Undo applies to the previous selection.')
  rerender(<></>)
  rerender(element())
  fireEvent.click(button('Undo'))
  await screen.findByText('Restored marks for 1 post')
  expect(request).toHaveBeenLastCalledWith(
    '/api/authors/studio/marks/undo',
    expect.objectContaining({ body: JSON.stringify({ undo: 'first-token' }) }),
  )
  expect(row('a')).toHaveFocus()
})

test('a selection without changes does not extend the earlier Undo deadline', async () => {
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'first-token' }))
    .mockResolvedValueOnce(Response.json({ count: 0, undo: null }))
  vi.stubGlobal('fetch', request)
  const { element, rerender } = setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByRole('button', { name: 'Undo' })
  now.mockReturnValue(start + 9_000)
  fireEvent.contextMenu(row('e'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('No changes. Undo applies to the previous selection.')
  expect(button('Undo')).toBeEnabled()
  rerender(<></>)
  now.mockReturnValue(start + 10_000)
  rerender(element())
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('a selection without changes cannot borrow Undo from a different author', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'studio-token' }))
    .mockResolvedValueOnce(Response.json({ count: 0, undo: null }))
  vi.stubGlobal('fetch', request)
  const { element, rerender } = setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByRole('button', { name: 'Undo' })
  rerender(element({ author: { ...savedAuthor, name: 'another' } }))
  fireEvent.contextMenu(row('e'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('0 posts marked as seen')
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  rerender(element())
  expect(await screen.findByRole('button', { name: 'Undo' })).toBeEnabled()
})

test('a failed selection never revives a token the server may have superseded', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'first-token' }))
    .mockResolvedValueOnce(undoFailure('library_unavailable'))
    .mockResolvedValueOnce(Response.json({ count: 0, undo: null }))
  vi.stubGlobal('fetch', request)
  setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByRole('button', { name: 'Undo' })
  fireEvent.contextMenu(row('e'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByRole('alert')
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  fireEvent.click(button('Actions'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('0 posts marked as seen')
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('a partial Undo can be retried after a sheet remount with the same token and focus target', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 2, undo: 'saved-token' }))
    .mockResolvedValueOnce(undoFailure('library_unavailable'))
    .mockResolvedValueOnce(Response.json({ count: 1 }))
  vi.stubGlobal('fetch', request)
  const { element, rerender } = setup()
  fireEvent.click(row('d'), { shiftKey: true })
  fireEvent.click(button('Actions'))
  fireEvent.click(menuItem('Mark as seen'))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot restore marks.')
  expect(button('Undo')).toHaveFocus()
  rerender(<></>)
  rerender(element())
  fireEvent.click(button('Undo'))
  expect(await screen.findByText('Restored marks for 1 post')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(3)
  for (const attempt of [2, 3]) {
    expect(request).toHaveBeenNthCalledWith(
      attempt,
      '/api/authors/studio/marks/undo',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ undo: 'saved-token' }) }),
    )
  }
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  expect(row('a')).toHaveFocus()
})

test('retrying a failed Undo never extends the original ten second window', async () => {
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'saved-token' }))
    .mockResolvedValueOnce(undoFailure('marks_busy'))
    .mockResolvedValueOnce(undoFailure('library_unavailable'))
  vi.stubGlobal('fetch', request)
  const { element, rerender } = setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  const undo = await screen.findByRole('button', { name: 'Undo' })
  now.mockReturnValue(start + 6_000)
  fireEvent.click(undo)
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot restore marks.')
  now.mockReturnValue(start + 8_000)
  fireEvent.click(button('Undo'))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
  expect(await screen.findByRole('button', { name: 'Undo' })).toBeEnabled()
  rerender(<></>)
  now.mockReturnValue(start + 10_000)
  rerender(element())
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('a delayed refresh cannot extend Undo even if the browser throttles its timer', async () => {
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  const refresh = responseGate()
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'saved-token' }))
    .mockReturnValueOnce(refresh.promise)
  vi.stubGlobal('fetch', request)
  const { client } = setup()
  const query = postQuery('studio', 'a')
  const post = { ...savedPost, id: 'a' }
  client.setQueryData(query.queryKey, post)
  const unsubscribe = new QueryObserver(client, query).subscribe(() => {})
  try {
    fireEvent.contextMenu(row('a'))
    fireEvent.click(menuItem('Mark as seen'))
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    now.mockReturnValue(start + 9_000)
    refresh.resolve(Response.json({ ...post, seen: true }))
    const undo = await screen.findByRole('button', { name: 'Undo' })
    now.mockReturnValue(start + 10_000)
    fireEvent.click(undo)
    expect(client.isMutating()).toBe(0)
    expect(request).toHaveBeenCalledTimes(2)
  } finally {
    unsubscribe()
  }
})

test('a late Undo failure reports the error without offering an expired token', async () => {
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  const restore = responseGate()
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ count: 1, undo: 'saved-token' }))
      .mockReturnValueOnce(restore.promise),
  )
  setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await screen.findByText('Restoring marks...')
  now.mockReturnValue(start + 11_000)
  restore.resolve(undoFailure('library_unavailable'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot restore marks.')
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('a final mark conflict removes Undo immediately even after a transient failure', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1, undo: 'saved-token' }))
    .mockRejectedValueOnce(new TypeError('Connection lost.'))
    .mockResolvedValueOnce(undoFailure('mark_conflict'))
  vi.stubGlobal('fetch', request)
  setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost.')
  fireEvent.click(button('Undo'))
  expect(await screen.findByText('Cannot restore marks.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('updated watched posts remain unread when marking the selection unseen', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ count: 1, undo: 'saved-token' }))
  vi.stubGlobal('fetch', request)
  setup()
  fireEvent.click(row('e'), { shiftKey: true })
  fireEvent.contextMenu(row('c'))
  fireEvent.click(menuItem('Mark as unseen'))
  expect(await screen.findByText('1 post marked as unseen')).toBeVisible()
  expect(request).toHaveBeenCalledExactlyOnceWith(
    '/api/authors/studio/marks/selection',
    expect.objectContaining({ body: JSON.stringify({ post_ids: ['c'], seen: false }) }),
  )
  expect(button('Undo')).toBeEnabled()
})

test('keeps the selection after a failed write and handles a retry with no changes', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ error: { code: 'failure', message: 'Save failed.' } }, { status: 409 }),
    )
    .mockResolvedValueOnce(Response.json({ count: 0, undo: null }))
  vi.stubGlobal('fetch', request)
  setup()
  fireEvent.contextMenu(row('c'))
  fireEvent.click(menuItem('Mark as unseen'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Save failed.')
  expect(screen.getByText('1 selected')).toBeVisible()
  fireEvent.click(button('Actions'))
  fireEvent.click(menuItem('Mark as unseen'))
  expect(await screen.findByText('0 posts marked as unseen')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  expect(button('Select')).toBeVisible()
})

test('does not clear a newer selection when a previous write finishes', async () => {
  const apply = responseGate()
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(apply.promise))
  setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('Marking posts...')
  fireEvent.click(row('c'), { ctrlKey: true })
  apply.resolve(Response.json({ count: 1, undo: 'saved-token' }))
  await waitFor(() => expect(button('Undo')).toBeEnabled())
  expect(screen.getByText('2 selected')).toBeVisible()
})

test('the Undo window starts after a slow save and cannot restart when reopening the sidebar', async () => {
  const apply = responseGate()
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(apply.promise))
  const { element, rerender } = setup()
  const started = Date.now()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('Marking posts...')
  const now = vi.spyOn(Date, 'now').mockReturnValue(started + 15_000)
  apply.resolve(Response.json({ count: 1, undo: 'saved-token' }))
  expect(await screen.findByRole('button', { name: 'Undo' })).toBeVisible()
  rerender(<></>)
  now.mockReturnValue(started + 23_000)
  rerender(element())
  expect(button('Undo')).toBeEnabled()
  rerender(<></>)
  now.mockReturnValue(started + 26_000)
  rerender(element())
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  fireEvent.contextMenu(row('b'))
  expect(screen.getByText('Locked posts cannot be marked.')).toBeVisible()
})

test('a delayed write preserves search focus and Undo falls back to the timeline for unmounted rows', async () => {
  const apply = responseGate()
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockReturnValueOnce(apply.promise)
      .mockResolvedValueOnce(Response.json({ count: 1 })),
  )
  const { element, rerender } = setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  await screen.findByText('Marking posts...')
  const search = screen.getByRole('textbox')
  search.focus()
  apply.resolve(Response.json({ count: 1, undo: 'saved-token' }))
  await screen.findByRole('button', { name: 'Undo' })
  expect(search).toHaveFocus()
  rerender(element({ posts: { rows: rows.slice(1), months: [], total: rows.length - 1 } }))
  button('Undo').focus()
  fireEvent.click(button('Undo'))
  expect(await screen.findByText('Restored marks for 1 post')).toBeVisible()
  expect(screen.getByLabelText('Post timeline')).toHaveFocus()
})

test('a late Undo leaves focus in the search field', async () => {
  const restore = responseGate()
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ count: 1, undo: 'token' }))
      .mockReturnValueOnce(restore.promise),
  )
  setup()
  fireEvent.contextMenu(row('a'))
  fireEvent.click(menuItem('Mark as seen'))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await screen.findByText('Restoring marks...')
  const search = screen.getByRole('textbox')
  search.focus()
  restore.resolve(Response.json({ count: 1 }))
  expect(await screen.findByText('Restored marks for 1 post')).toBeVisible()
  expect(search).toHaveFocus()
})
