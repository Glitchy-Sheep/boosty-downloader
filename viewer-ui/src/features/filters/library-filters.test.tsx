import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { PostFiltersBar } from '@/features/filters/library-filters'
import { createQueryClient } from '@/library/data/queries'
import type { FilterFacets } from '@/library/model/api.gen'
import type { Filters } from '@/library/model/filters'
import { TabActive } from '@/ui-kit/tab-activity'

const facets: FilterFacets = {
  kinds: { all: 6, files: 1, videos: 2, images: 3, audio: 0 },
  statuses: { all: 6, fav: 3, unseen: 4, locked: 1, incomplete: 0 },
  tags: [
    { tag: 'art', count: 4 },
    { tag: 'ПЕРО', count: 3 },
    { tag: '#mixed', count: 0 },
  ],
  total_tags: 6,
}
afterEach(() => vi.unstubAllGlobals())

function setup(initial: Filters = {}, active = true) {
  const client = createQueryClient()
  const request = vi.fn<typeof fetch>(async () => Response.json(facets))
  vi.stubGlobal('fetch', request)
  const change = vi.fn<(patch: Filters) => void>()
  function Toolbar({ visible }: { visible: boolean }) {
    const [filters, setFilters] = useState(initial)
    return (
      <QueryClientProvider client={client}>
        <TabActive value={visible}>
          <PostFiltersBar
            author="name / +"
            filters={filters}
            tags={facets.tags}
            onChange={(patch) => {
              change(patch)
              setFilters({ ...filters, ...patch })
            }}
          />
        </TabActive>
      </QueryClientProvider>
    )
  }
  const view = render(<Toolbar visible={active} />)
  return {
    request,
    change,
    toggle: (visible: boolean) => view.rerender(<Toolbar visible={visible} />),
  }
}

function button(name: string) {
  return screen.getByRole('button', { name })
}
function press(target: HTMLElement, key: string) {
  fireEvent.keyDown(target, { key })
}

test('loads contextual counts on demand and toggles multiple choices without touching search or order', async () => {
  const { request, change } = setup({ q: '001 +', kind: 'images', order: 'oldest' })
  expect(request).not.toHaveBeenCalled()
  const trigger = button('Media type')
  press(trigger, 'm')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  press(trigger, 'End')
  await waitFor(() => expect(button('Audio')).toHaveFocus())
  await waitFor(() => expect(button('Files')).toHaveTextContent('Files1'))
  expect(request.mock.calls[0]?.[0]).toBe(
    '/api/authors/name%20%2F%20%2B/post-facets?q=001+%2B&kind=images',
  )
  expect(request.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  expect(button('Photos')).toHaveAttribute('aria-pressed', 'true')
  press(button('Audio'), 'ArrowDown')
  expect(button('All media')).toHaveFocus()
  press(button('All media'), 'ArrowUp')
  expect(button('Audio')).toHaveFocus()
  press(button('Audio'), 'Home')
  expect(button('All media')).toHaveFocus()
  press(button('All media'), 'ArrowDown')
  expect(button('Videos')).toHaveFocus()
  press(button('Videos'), 'End')
  expect(button('Audio')).toHaveFocus()
  press(button('Audio'), 'ArrowUp')
  expect(button('Files')).toHaveFocus()
  fireEvent.click(button('Files'))
  expect(change).toHaveBeenLastCalledWith({ kind: ['images', 'files'] })
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(button('Audio'))
  expect(change).toHaveBeenLastCalledWith({ kind: ['images', 'files', 'audio'] })
  fireEvent.click(button('Photos'))
  expect(change).toHaveBeenLastCalledWith({ kind: ['files', 'audio'] })
  press(button('Audio'), 'Escape')
  await waitFor(() => expect(trigger).toHaveFocus())
  fireEvent.click(button('Remove Files'))
  expect(change).toHaveBeenLastCalledWith({ kind: 'audio' })
  expect(trigger).toHaveFocus()
  fireEvent.click(trigger)
  fireEvent.click(button('All media'))
  expect(change).toHaveBeenLastCalledWith({ kind: undefined })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

test('filters exact tags by folded substrings and lets Escape clear the draft before closing', async () => {
  const { change } = setup()
  const trigger = button('Tags')
  press(trigger, 'ArrowDown')
  const search = await screen.findByRole('searchbox', { name: 'Search tags' })
  await waitFor(() => expect(search).toHaveFocus())
  press(search, 'Home')
  press(search, 'End')
  press(search, 'Enter')
  expect(search).toHaveFocus()
  expect(change).not.toHaveBeenCalled()
  press(search, 'ArrowDown')
  expect(button('All tags')).toHaveFocus()
  press(button('All tags'), 'ArrowUp')
  expect(button('#mixed')).toHaveFocus()
  expect(button('#mixed')).toHaveTextContent(/^#mixed/)
  search.focus()
  fireEvent.change(search, { target: { value: ' #пер ' } })
  expect(screen.queryByRole('button', { name: 'All tags' })).not.toBeInTheDocument()
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(change).not.toHaveBeenCalled()
  press(search, 'Enter')
  expect(change).toHaveBeenCalledWith({ tag: 'ПЕРО' })
  expect(search).toHaveFocus()
  expect(button('ПЕРО')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.change(search, { target: { value: 'absent' } })
  expect(await screen.findByText('No matching tags')).toBeVisible()
  press(search, 'ArrowDown')
  press(search, 'Enter')
  expect(change).toHaveBeenCalledTimes(1)
  press(search, 'Escape')
  expect(search).toHaveValue('')
  expect(button('All tags')).toBeVisible()
  fireEvent.click(button('art'))
  expect(change).toHaveBeenLastCalledWith({ tag: ['ПЕРО', 'art'] })
  press(search, 'Escape')
  await waitFor(() => expect(trigger).toHaveFocus())
  fireEvent.click(button('Remove ПЕРО'))
  expect(change).toHaveBeenLastCalledWith({ tag: 'art' })
  expect(trigger).toHaveFocus()
})

test('closing Tags preserves focus moved to post search immediately after Escape', async () => {
  setup()
  render(<input aria-label="Search posts" />)
  fireEvent.click(button('Tags'))
  const tags = screen.getByRole('searchbox', { name: 'Search tags' })
  await waitFor(() => expect(tags).toHaveFocus())
  const posts = screen.getByRole('textbox', { name: 'Search posts' })

  press(tags, 'Escape')
  expect(button('Tags')).toHaveAttribute('aria-expanded', 'false')
  posts.focus()
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

  expect(posts).toHaveFocus()
})

test('status choice is exclusive, individual legacy flags stay removable, and clear affects only groups', async () => {
  const { change } = setup({ q: 'search', order: 'oldest', tag: 'art', fav: 1, unseen: 1 })
  fireEvent.click(button('Remove Favorites'))
  expect(button('Remove Unseen')).toBeVisible()
  const status = button('Status')
  expect(status).toHaveFocus()
  fireEvent.click(status)
  fireEvent.click(button('Locked'))
  expect(change).toHaveBeenLastCalledWith({
    locked: 1,
    fav: undefined,
    unseen: undefined,
    incomplete: undefined,
  })
  expect(screen.queryByRole('button', { name: 'Remove Unseen' })).not.toBeInTheDocument()
  fireEvent.click(status)
  fireEvent.click(button('Not fully downloaded'))
  expect(button('Remove Not fully downloaded')).toBeVisible()
  fireEvent.click(button('Clear filters'))
  expect(change).toHaveBeenLastCalledWith({
    kind: undefined,
    tag: undefined,
    locked: undefined,
    fav: undefined,
    unseen: undefined,
    incomplete: undefined,
  })
  expect(button('Media type')).toHaveFocus()
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('a failed facet request can retry without losing the search draft or the current choices', async () => {
  const { request, toggle } = setup({ tag: 'art' })
  request.mockResolvedValueOnce(Response.json(null, { status: 503 }))
  fireEvent.click(button('Tags'))
  const alert = await screen.findByRole('alert')
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'art' } })
  expect(button('art')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(button('art')).toHaveTextContent('#art4'))
  expect(search).toHaveValue('art')
  toggle(false)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(button('Media type'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  toggle(true)
  expect(button('Tags')).toHaveAttribute('aria-expanded', 'false')
})
