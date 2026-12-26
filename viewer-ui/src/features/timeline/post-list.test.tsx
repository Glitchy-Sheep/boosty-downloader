import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render as renderUi, screen, waitFor } from '@testing-library/react'
import { createRef, type ReactElement } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { PostList } from '@/features/timeline/post-list'
import type { TimelineSnapshot } from '@/features/timeline/timeline-session'
import { createQueryClient } from '@/library/data/queries'
import { savedRow } from '@/test/post-fixtures'

const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')

function render(ui: ReactElement) {
  const client = createQueryClient()
  return renderUi(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(240)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const content = this.firstElementChild
    if (!(content instanceof HTMLElement)) return 0
    const formula = /^calc\(100% \+ (?<offset>[\d.]+)px\)$/.exec(content.style.height)?.groups
    if (formula)
      return Math.max(
        Number.parseFloat(content.style.minHeight),
        Number(formula.offset) + this.clientHeight,
      )
    return Number.parseFloat(content.style.height) || 0
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions): void {
      this.scrollTop = Math.max(
        0,
        Math.min(options.top ?? this.scrollTop, this.scrollHeight - this.clientHeight),
      )
      this.dispatchEvent(new Event('scroll'))
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
})

const posts = Array.from({ length: 8 }, (_, index) => 2026 - index).flatMap((year) =>
  ['11', '03'].flatMap((month) =>
    [20, 15, 10, 5].map((day) => ({
      ...savedRow,
      id: `${year}-${month}-${day}`,
      title: `Post ${year}-${month}-${day}`,
      created_at: `${year}-${month}-${String(day).padStart(2, '0')}T00:00:00Z`,
    })),
  ),
)

function props() {
  return {
    author: 'studio',
    posts,
    currentId: '2026-11-20',
    listKey: 'studio|',
    isStale: false,
    navigationDisabled: false,
    width: 360,
    emptyMessage: 'No matching posts.',
    postHref: (id: string) => `#${id}`,
    onPost: vi.fn(),
  }
}

function pinnedMonth(): HTMLButtonElement {
  return screen.getByLabelText('Post timeline').querySelector('[data-pinned="true"] button')!
}

function jumpToMonth(month: string) {
  fireEvent.keyDown(pinnedMonth(), { key: 'Enter' })
  fireEvent.click(screen.getByRole('menu').querySelector(`[data-target-month="${month}"]`)!)
}

test('jumps through the real virtual timeline without selecting a post and follows scrolling', async () => {
  const input = props()
  render(<PostList {...input} />)
  const timeline = screen.getByLabelText('Post timeline')
  expect(pinnedMonth().closest('h2')).toHaveAttribute('data-month', '2026-11')
  jumpToMonth('2021-03')
  await waitFor(() => expect(pinnedMonth().closest('h2')).toHaveAttribute('data-month', '2021-03'))
  expect(timeline.scrollTop).toBeGreaterThan(0)
  expect(screen.getByText('Post 2021-03-20')).toBeInTheDocument()
  expect(input.onPost).not.toHaveBeenCalled()
  fireEvent.scroll(timeline, { target: { scrollTop: 0 } })
  await waitFor(() => expect(pinnedMonth().closest('h2')).toHaveAttribute('data-month', '2026-11'))
  expect(timeline.querySelector('[aria-current="page"]')).toHaveAttribute(
    'data-post-id',
    input.currentId,
  )
})

test('replaces month targets after filtering and keeps an unavailable list disabled', async () => {
  const input = props()
  const { rerender } = render(<PostList {...input} />)
  const filtered = posts.filter((post) => post.created_at.startsWith('2021-03'))
  rerender(<PostList {...input} posts={filtered} listKey="studio|tag=march" />)
  await waitFor(() => expect(pinnedMonth().closest('h2')).toHaveAttribute('data-month', '2021-03'))
  fireEvent.keyDown(pinnedMonth(), { key: 'Enter' })
  expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  rerender(<PostList {...input} posts={filtered} listKey="studio|tag=march" navigationDisabled />)
  expect(pinnedMonth()).toBeDisabled()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(input.onPost).not.toHaveBeenCalled()
})

test('keeps remaining rows visible when the anchored post leaves the same filtered list', () => {
  const input = props()
  const view = render(<PostList {...input} />)
  const timeline = screen.getByLabelText('Post timeline')
  act(() => timeline.scrollTo({ top: timeline.scrollHeight - timeline.clientHeight }))
  const remaining = posts.slice(0, 3)
  expect(remaining.some((post) => post.id === firstUnobscuredPost(timeline).id)).toBe(false)

  view.rerender(<PostList {...input} posts={remaining} />)

  const content = timeline.firstElementChild as HTMLElement
  const lastOffset = Math.max(0, Number.parseFloat(content.style.minHeight) - timeline.clientHeight)
  expect(timeline.scrollTop).toBeLessThanOrEqual(lastOffset)
  expect(remaining.some((post) => post.id === firstUnobscuredPost(timeline).id)).toBe(true)
  expect(input.onPost).not.toHaveBeenCalled()
})

test.each([false, true])(
  'restores a saved row across remount and width change, snippets=%s',
  (snippets) => {
    const viewport = { width: 360, height: 240 }
    responsiveViewport(viewport)
    const timelineSession = createRef<TimelineSnapshot | null>()
    const input = {
      ...props(),
      timelineSession,
      posts: posts.map((post) => ({
        ...post,
        match: snippets
          ? { title: [], text: [{ text: 'A matching snippet', matched: true }] }
          : null,
      })),
    }
    const view = render(<PostList {...input} />)
    const timeline = screen.getByLabelText('Post timeline')
    act(() => timeline.scrollTo({ top: 2647 }))
    const before = firstUnobscuredPost(timeline)
    expect(timelineSession.current?.anchor).not.toBeNull()

    view.rerender(<></>)
    viewport.width = 310
    view.rerender(<PostList {...input} width={viewport.width} />)

    const after = firstUnobscuredPost(screen.getByLabelText('Post timeline'))
    expect(after.id).toBe(before.id)
    expect(after.top).toBeCloseTo(before.top, 5)
    expect(after.id).not.toBe(input.currentId)
  },
)

test('restores an end anchor into a taller sidebar without losing the virtual rows', () => {
  const viewport = { width: 360, height: 240 }
  responsiveViewport(viewport)
  const timelineSession = createRef<TimelineSnapshot | null>()
  const input = { ...props(), timelineSession }
  const view = render(<PostList {...input} />)
  const timeline = screen.getByLabelText('Post timeline')
  act(() => timeline.scrollTo({ top: timeline.scrollHeight - timeline.clientHeight }))
  const before = firstUnobscuredPost(timeline)

  view.rerender(<></>)
  viewport.height = 600
  viewport.width = 310
  view.rerender(<PostList {...input} width={viewport.width} />)

  const restored = screen.getByLabelText('Post timeline')
  expect(firstUnobscuredPost(restored)).toEqual(before)
  expect(restored.querySelectorAll('[data-post-id]').length).toBeGreaterThan(0)
})

test.each(['selection', 'filters'])('ignores a saved anchor after %s changes', (change) => {
  const timelineSession = createRef<TimelineSnapshot | null>()
  const input = { ...props(), timelineSession }
  const view = render(<PostList {...input} />)
  act(() => screen.getByLabelText('Post timeline').scrollTo({ top: 2647 }))
  view.rerender(<></>)
  const next =
    change === 'selection'
      ? { ...input, currentId: '2026-11-15' }
      : { ...input, listKey: 'studio|kind=images' }

  view.rerender(<PostList {...next} />)

  expect(screen.getByLabelText('Post timeline').scrollTop).toBeLessThan(200)
  expect(timelineSession.current?.currentId).toBe(next.currentId)
  expect(timelineSession.current?.listKey).toBe(next.listKey)
})

test('keeps a saved anchor until replacement data finishes loading', () => {
  const timelineSession = createRef<TimelineSnapshot | null>()
  const input = { ...props(), timelineSession }
  const view = render(<PostList {...input} />)
  act(() => screen.getByLabelText('Post timeline').scrollTo({ top: 2647 }))
  const saved = timelineSession.current
  view.rerender(<></>)
  view.rerender(<PostList {...input} isStale />)
  expect(timelineSession.current).toBe(saved)

  view.rerender(<PostList {...input} />)

  expect(screen.getByLabelText('Post timeline').scrollTop).toBe(2647)
  expect(timelineSession.current?.anchor).toEqual(saved?.anchor)
})

test('keeps rows visible when the saved row disappears while the sidebar is closed', () => {
  const timelineSession = createRef<TimelineSnapshot | null>()
  const input = { ...props(), timelineSession }
  const view = render(<PostList {...input} />)
  const timeline = screen.getByLabelText('Post timeline')
  act(() => timeline.scrollTo({ top: timeline.scrollHeight - timeline.clientHeight }))
  view.rerender(<></>)
  const remaining = posts.slice(0, 3)

  view.rerender(<PostList {...input} posts={remaining} />)

  const restored = screen.getByLabelText('Post timeline')
  expect(restored.scrollTop).toBeLessThanOrEqual(restored.scrollHeight - restored.clientHeight)
  expect(remaining.some((post) => post.id === firstUnobscuredPost(restored).id)).toBe(true)
  expect(timelineSession.current?.anchor?.key).toBe(`post:${remaining[0]?.id}`)
})

test('omits the month selector for loading and empty results', () => {
  const input = props()
  const { rerender } = render(<PostList {...input} posts={undefined} navigationDisabled />)
  expect(screen.getByRole('status', { name: 'Loading posts' })).toBeVisible()
  expect(screen.queryByRole('button', { name: /Jump to month/ })).not.toBeInTheDocument()
  rerender(<PostList {...input} posts={[]} />)
  expect(screen.getByRole('status')).toHaveTextContent('No matching posts.')
  expect(screen.queryByRole('button', { name: /Jump to month/ })).not.toBeInTheDocument()
})

type TimelineViewport = { width: number; height: number }
type TimelinePlace = { id: string | null; top: number }
type TimelineResize = {
  observer: ResizeObserver
  notify: ResizeObserverCallback
  targets: Set<Element>
  disconnect: () => void
}

function responsiveViewport(viewport: TimelineViewport) {
  const observed: TimelineResize[] = []
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => viewport.width)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => viewport.height)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => viewport.height)
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      readonly targets = new Set<Element>()
      readonly disconnect = vi.fn()
      constructor(notify: ResizeObserverCallback) {
        observed.push({
          observer: this,
          notify,
          targets: this.targets,
          disconnect: this.disconnect,
        })
      }
      observe(target: Element): void {
        this.targets.add(target)
      }
      unobserve(target: Element): void {
        this.targets.delete(target)
      }
    },
  )
  return {
    observed,
    resize: (target: Element): void => {
      const box = { inlineSize: viewport.width, blockSize: viewport.height }
      const entry: ResizeObserverEntry = {
        target,
        contentRect: new DOMRect(0, 0, viewport.width, viewport.height),
        borderBoxSize: [box],
        contentBoxSize: [box],
        devicePixelContentBoxSize: [box],
      }
      for (const observer of observed)
        if (observer.targets.has(target)) observer.notify([entry], observer.observer)
    },
  }
}

function firstUnobscuredPost(timeline: HTMLElement): TimelinePlace {
  for (const post of timeline.querySelectorAll('[data-post-id]')) {
    const row = post.closest('[data-post-row]')?.parentElement
    if (!row) continue
    const top = Number.parseFloat(row.style.transform.slice('translateY('.length))
    const height = Number.parseFloat(row.style.height)
    if (
      top + height >
      timeline.scrollTop + Number.parseFloat(timeline.style.getPropertyValue('--post-month-height'))
    )
      return { id: post.getAttribute('data-post-id'), top: top - timeline.scrollTop }
  }
  throw new Error('No unobscured post in the virtual viewport')
}

test.each([false, true])(
  'keeps the exact bottom anchor across native clamps and rerenders, snippets=%s',
  (snippets) => {
    const viewport = { width: 330, height: 240 }
    const observer = responsiveViewport(viewport)
    const input = props()
    const rows = posts.map((post) => ({
      ...post,
      match: snippets ? { title: [], text: [{ text: 'A matching snippet', matched: true }] } : null,
    }))
    const view = render(<PostList {...input} posts={rows} width={viewport.width} />)
    const timeline = screen.getByLabelText('Post timeline')
    act(() => timeline.scrollTo({ top: timeline.scrollHeight - timeline.clientHeight }))
    const anchor = firstUnobscuredPost(timeline)
    const oldOffset = timeline.scrollTop
    viewport.width = 340
    viewport.height += 40
    act(() => timeline.scrollTo({ top: oldOffset }))
    // The physical extent follows viewport growth before any resize observer runs.
    expect(timeline.scrollTop).toBe(oldOffset)
    expect(firstUnobscuredPost(timeline)).toEqual(anchor)
    view.rerender(<PostList {...input} posts={rows} width={viewport.width} />)
    act(() => observer.resize(timeline))
    expect(firstUnobscuredPost(timeline)).toEqual(anchor)
    expect(timeline.scrollTop).toBeGreaterThan(oldOffset - 40)
    const restoredHeight = timeline.scrollHeight
    view.rerender(<PostList {...input} posts={rows} width={viewport.width} isStale />)
    expect(timeline.scrollHeight).toBe(restoredHeight)
    expect(firstUnobscuredPost(timeline)).toEqual(anchor)
    for (const width of [350, 360, 370, 380, 370, 360, 350, 340]) {
      viewport.width = width
      view.rerender(<PostList {...input} posts={rows} width={width} />)
      act(() => observer.resize(timeline))
      expect(firstUnobscuredPost(timeline)).toEqual(anchor)
    }
    view.unmount()
    expect(observer.observed.some((item) => vi.mocked(item.disconnect).mock.calls.length > 0)).toBe(
      true,
    )
  },
)

test('height-only reflow preserves the bottom row while a reader scroll establishes a fresh anchor', () => {
  const viewport = { width: 360, height: 240 }
  const observer = responsiveViewport(viewport)
  const input = props()
  const view = render(<PostList {...input} />)
  const timeline = screen.getByLabelText('Post timeline')
  const logicalHeight = timeline.scrollHeight
  act(() => timeline.scrollTo({ top: logicalHeight - viewport.height }))
  const anchor = firstUnobscuredPost(timeline)
  viewport.height += 50
  act(() => {
    timeline.scrollTo({ top: timeline.scrollTop })
    observer.resize(timeline)
  })
  expect(firstUnobscuredPost(timeline)).toEqual(anchor)
  expect(timeline.scrollHeight).toBe(logicalHeight + 50)
  act(() => timeline.scrollTo({ top: timeline.scrollTop - 500 }))
  const readerPlace = firstUnobscuredPost(timeline)
  expect(timeline.scrollHeight).toBe(logicalHeight)
  viewport.width = 420
  view.rerender(<PostList {...input} width={viewport.width} />)
  act(() => observer.resize(timeline))
  expect(firstUnobscuredPost(timeline)).toEqual(readerPlace)
})

test('month, selection and filter navigation replace a retained resize anchor', () => {
  const viewport = { width: 360, height: 240 }
  const observer = responsiveViewport(viewport)
  const input = props()
  const view = render(<PostList {...input} />)
  const timeline = screen.getByLabelText('Post timeline')
  act(() => timeline.scrollTo({ top: timeline.scrollHeight - viewport.height }))
  viewport.height = 300
  act(() => observer.resize(timeline))
  jumpToMonth('2023-11')
  const monthPlace = firstUnobscuredPost(timeline)
  expect(monthPlace.id).toBe('2023-11-20')
  viewport.width = 400
  view.rerender(<PostList {...input} width={viewport.width} />)
  expect(firstUnobscuredPost(timeline)).toEqual(monthPlace)
  view.rerender(<PostList {...input} width={viewport.width} currentId="2025-03-15" />)
  expect(timeline.querySelector('[aria-current="page"]')).toHaveAttribute(
    'data-post-id',
    '2025-03-15',
  )
  const selectedPlace = firstUnobscuredPost(timeline)
  viewport.width = 420
  view.rerender(<PostList {...input} width={viewport.width} currentId="2025-03-15" />)
  expect(firstUnobscuredPost(timeline)).toEqual(selectedPlace)
  view.rerender(
    <PostList
      {...input}
      posts={posts.slice(-4)}
      width={viewport.width}
      listKey="other-filter"
      currentId={undefined}
    />,
  )
  expect(timeline.scrollTop).toBe(0)
})

test('reserves scroll range to pin a short final month and returns focus to its header', () => {
  const view = render(<PostList {...props()} posts={posts.slice(0, 5)} />)
  const timeline = screen.getByLabelText('Post timeline')
  expect(timeline.style.getPropertyValue('--post-month-height')).toBe('34px')
  jumpToMonth('2026-03')
  expect(pinnedMonth().closest('h2')).toHaveAttribute('data-month', '2026-03')
  expect(pinnedMonth()).toHaveFocus()
  expect(firstUnobscuredPost(timeline)).toEqual({ id: '2026-03-20', top: 34 })
  fireEvent.keyDown(pinnedMonth(), { key: 'Enter' })
  fireEvent.scroll(timeline)
  expect(screen.getByRole('menu')).toBeVisible()
  fireEvent.scroll(timeline, { target: { scrollTop: 0 } })
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  view.rerender(<PostList {...props()} posts={[]} hideEmpty />)
  expect(screen.getByRole('status')).toHaveClass('sr-only')
})

test('the mobile sheet uses touch-size month headers without covering the target row', () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    Object.assign(media(query), { matches: false }),
  )
  render(<PostList {...props()} />)
  const timeline = screen.getByLabelText('Post timeline')
  expect(timeline.style.getPropertyValue('--post-month-height')).toBe('44px')
  jumpToMonth('2021-03')
  expect(firstUnobscuredPost(timeline)).toEqual({ id: '2021-03-20', top: 44 })
})
