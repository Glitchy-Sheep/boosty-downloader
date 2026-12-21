import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render as renderUi, screen } from '@testing-library/react'
import { createRef, type ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Sidebar, type SidebarProps } from '@/features/timeline/sidebar'
import { createQueryClient, facetsQuery } from '@/library/data/queries'
import type { Author } from '@/library/model/api.gen'
import { NO_FILTERS, filtersSearchParams, type Filters } from '@/library/model/filters'

vi.mock('@/ui-kit/hooks/use-element-width', () => ({ useElementWidth: () => 360 }))
vi.mock('@/features/timeline/bulk-marks', () => ({ BulkMarks: () => null }))
vi.mock('@/features/timeline/post-list', () => ({
  PostList: ({ emptyMessage }: { emptyMessage: string }) => <p>{emptyMessage}</p>,
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function render(ui: ReactElement, filters: Filters = {}) {
  const client = createQueryClient()
  client.setQueryData(facetsQuery('author', 'post', filtersSearchParams(filters)).queryKey, {
    kinds: { all: 8, images: 4, videos: 1, files: 1, audio: 2 },
    statuses: { all: 8, unseen: 3, fav: 1, locked: 2, incomplete: 0 },
    tags: [{ tag: '2024', count: 3 }],
    total_tags: 8,
  })
  return renderUi(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

function mobile() {
  const matchMedia = window.matchMedia
  vi.stubGlobal('matchMedia', (media: string) =>
    Object.assign(matchMedia(media), { matches: false }),
  )
}

const author: Author = {
  name: 'author',
  title: 'Studio',
  description: '',
  avatar_url: null,
  cover_url: null,
  posts: 8,
  locked: 2,
  unseen: 3,
  favorites: 1,
  storage: { videos: 0, images: 0, files: 0, audio: 0 },
}

function props(filters: Filters = {}): SidebarProps {
  return {
    author,
    filters,
    posts: { rows: [], months: [], total: 0 },
    tags: [{ tag: '2024', count: 3 }],
    loading: false,
    updating: false,
    error: null,
    onRetry: vi.fn(),
    onFilters: vi.fn(),
    onPost: vi.fn(),
    postHref: (id) => `#${id}`,
  }
}

describe('Sidebar filters', () => {
  it('preserves all other fields when one filter changes', () => {
    const filters: Filters = {
      q: 'paint',
      tag: '2024',
      kind: 'images',
      locked: 1,
      order: 'oldest',
    }
    const input = props(filters)
    render(<Sidebar {...input} />, filters)
    fireEvent.click(screen.getByRole('button', { name: 'Media type' }))
    fireEvent.click(screen.getByRole('button', { name: 'Videos' }))
    expect(input.onFilters).toHaveBeenCalledWith(
      { ...filters, kind: ['images', 'videos'] },
      { replace: false },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove Locked' }))
    expect(input.onFilters).toHaveBeenLastCalledWith(
      { ...filters, locked: undefined },
      { replace: false },
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort order' }), {
      target: { value: 'newest' },
    })
    expect(input.onFilters).toHaveBeenLastCalledWith(
      { ...filters, order: undefined },
      { replace: false },
    )
  })

  it('clears applied choices while preserving query, order and numeric tag strings', () => {
    const input = props({ q: 'test', tag: '2024', locked: 1, order: 'oldest' })
    render(<Sidebar {...input} />)
    expect(screen.getByRole('button', { name: 'Remove 2024' })).toHaveTextContent('#2024')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(input.onFilters).toHaveBeenCalledExactlyOnceWith(
      { ...NO_FILTERS, q: 'test', order: 'oldest' },
      { replace: false },
    )
  })

  it('resets every field and cancels unsent search text from the empty mobile list', () => {
    vi.useFakeTimers()
    mobile()
    const input = props({ kind: 'images' })
    const { rerender } = render(<Sidebar {...input} />)
    const search = screen.getByRole('textbox', { name: 'Search posts' })
    fireEvent.change(search, { target: { value: 'pending-search' } })
    act(() => {
      vi.advanceTimersByTime(47)
    })
    expect(screen.getByRole('heading', { name: 'No posts match these filters' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset all filters' }))
    rerender(<Sidebar {...input} filters={{}} />)
    expect(search).toHaveValue('')
    act(() => {
      vi.advanceTimersByTime(450)
    })
    expect(input.onFilters).toHaveBeenCalledExactlyOnceWith(NO_FILTERS)
  })

  it('keeps the previous empty search visible on mobile while the next query loads', () => {
    mobile()
    const input = props({ q: 'atlas' })
    render(<Sidebar {...input} updating resultFilters={{ q: 'atla' }} />)
    expect(screen.getByRole('textbox', { name: 'Search posts' })).toHaveValue('atlas')
    expect(screen.getByRole('heading', { name: 'No posts match “atla”' })).toBeVisible()
    expect(screen.getByLabelText('Updating posts')).toBeInTheDocument()
  })

  it('can clear only the mobile search and return focus while keeping all other filters', () => {
    mobile()
    const input = props({ q: '  cats  ', tag: '2024', unseen: 1, order: 'oldest' })
    const search = createRef<HTMLInputElement>()
    render(<Sidebar {...input} searchInputRef={search} />)
    expect(screen.getByRole('heading', { name: 'No posts match “cats”' })).toBeVisible()
    expect(screen.getByText(/see all 8 posts/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(input.onFilters).toHaveBeenCalledExactlyOnceWith(
      { ...input.filters, q: undefined },
      { replace: true },
    )
    expect(search.current).toHaveFocus()
    expect(search.current).toHaveValue('')
  })

  it.each([
    { status: 'unseen', name: 'Unseen posts', text: '3 unseen' },
    { status: 'fav', name: 'Favorite posts', text: '1 favorite' },
  ] as const)(
    'switches to $status exclusively from the summary and toggles it back off',
    ({ status, name, text }) => {
      const input = props({ locked: 1, tag: ['2024', 'travel'] })
      const { rerender } = render(<Sidebar {...input} />)
      const summary = screen.getByRole('button', { name, pressed: false })
      expect(summary).toHaveTextContent(text)
      expect(summary).toHaveAccessibleDescription(text)
      fireEvent.click(summary)
      const filters = { ...input.filters, locked: undefined, [status]: 1 }
      expect(input.onFilters).toHaveBeenLastCalledWith(filters, { replace: false })
      rerender(<Sidebar {...input} filters={filters} />)
      expect(summary).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(summary)
      expect(input.onFilters).toHaveBeenLastCalledWith(
        { tag: input.filters.tag },
        { replace: false },
      )
      const result = screen.getByRole('button', { name: 'Clear the status filter' })
      expect(result).toHaveTextContent('0 posts')
      expect(result).toHaveAccessibleDescription('0 posts')
      fireEvent.click(result)
      expect(input.onFilters).toHaveBeenLastCalledWith(
        { tag: input.filters.tag },
        { replace: false },
      )
    },
  )

  it('publishes the search after debounce and preserves it when reversing the sort', () => {
    vi.useFakeTimers()
    const input = props({ kind: 'videos', unseen: 1 })
    const { rerender } = render(<Sidebar {...input} />)
    const search = screen.getByRole('textbox', { name: 'Search posts' })
    fireEvent.change(search, { target: { value: 'archive' } })
    act(() => {
      vi.advanceTimersByTime(250)
    })
    const filters = { ...input.filters, q: 'archive' }
    expect(input.onFilters).toHaveBeenCalledExactlyOnceWith(filters, { replace: true })
    rerender(<Sidebar {...input} filters={filters} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort order' }), {
      target: { value: 'oldest' },
    })
    expect(input.onFilters).toHaveBeenLastCalledWith(
      { ...filters, order: 'oldest' },
      { replace: false },
    )
    fireEvent.keyDown(search, { key: 'Escape' })
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(input.onFilters).toHaveBeenLastCalledWith(input.filters, { replace: true })
  })

  it('shows loading and fallback errors separately from filtered results', () => {
    const input = props()
    const { rerender } = render(<Sidebar {...input} posts={undefined} loading />)
    expect(screen.getByText('Loading posts...')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled()
    rerender(<Sidebar {...input} posts={undefined} error={new Error()} tagsError={new Error()} />)
    expect(screen.getByText('Could not load posts.')).toBeVisible()
    expect(screen.getByText('Could not load tags.')).toBeVisible()
    expect(screen.getByText('Posts unavailable')).toBeVisible()
    rerender(<Sidebar {...input} posts={undefined} />)
    expect(screen.getByText('0 posts')).toBeVisible()
  })

  it('retains an exact selected tag while the tag request fails and retries independently', () => {
    const input = props({ tag: 'Unavailable tag' })
    const retryTags = vi.fn()
    render(
      <Sidebar
        {...input}
        tags={[]}
        tagsError={new Error('Tags are unavailable.')}
        onRetryTags={retryTags}
        error={new Error('Posts are unavailable.')}
        posts={undefined}
      />,
    )
    expect(screen.getByRole('button', { name: 'Remove Unavailable tag' })).toHaveTextContent(
      '#Unavailable tag',
    )
    expect(screen.getByText('Tags are unavailable.')).toHaveAttribute('role', 'alert')
    expect(screen.getByText('Posts are unavailable.')).toHaveAttribute('role', 'alert')
    fireEvent.click(screen.getByRole('button', { name: 'Retry tags' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry posts' }))
    expect(retryTags).toHaveBeenCalledTimes(1)
    expect(input.onRetry).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('No posts match the filters.')).not.toBeInTheDocument()
  })

  it('distinguishes an empty author from an empty filtered list', () => {
    const input = props()
    const { rerender } = render(<Sidebar {...input} />)
    expect(screen.getByText('No posts match the filters.')).toBeVisible()
    rerender(<Sidebar {...input} author={{ ...author, title: '', posts: 0 }} />)
    expect(screen.getByRole('complementary', { name: 'Posts of author' })).toBeVisible()
    expect(screen.getByText('No posts yet.')).toBeVisible()
  })
})
