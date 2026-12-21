import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { MediaFiltersBar } from '@/features/filters/library-filters'
import { createQueryClient, facetsQuery } from '@/library/data/queries'
import type { FilterFacets } from '@/library/model/api.gen'
import {
  mediaSearchParams,
  type MediaFilterUpdate,
  type MediaSearch,
} from '@/library/model/media-filters'

const facets: FilterFacets = {
  kinds: { all: 2030, images: 2000, videos: 20, audio: 10, files: 12 },
  statuses: { all: 2030, unseen: 100, fav: 50, locked: 0, incomplete: 0 },
  tags: [
    { tag: 'drawing', count: 10 },
    { tag: '2024', count: 8 },
  ],
  total_tags: 2,
}

function setup(initial: MediaSearch = {}, updating = false) {
  const client = createQueryClient()
  const change = vi.fn<(update: MediaFilterUpdate) => void>()
  const tree = (filters: MediaSearch, busy: boolean) => {
    client.setQueryData(facetsQuery('studio', 'media', mediaSearchParams(filters)).queryKey, facets)
    return (
      <QueryClientProvider client={client}>
        <MediaFiltersBar
          author="studio"
          filters={filters}
          total={2030}
          updating={busy}
          onChange={change}
        />
      </QueryClientProvider>
    )
  }
  const view = render(tree(initial, updating))
  return {
    patch: (previous: MediaSearch = {}) => {
      const update = change.mock.lastCall![0]
      return typeof update === 'function' ? update(previous) : update
    },
    rerender: (filters: MediaSearch) => {
      view.rerender(tree(filters, false))
    },
  }
}

function openMenu(name: string) {
  const group = screen.getByRole('group', { name: 'Media filters' })
  fireEvent.click(within(group).getByRole('button', { name }))
  return within(screen.getByRole('group', { name }))
}

test('shows every canonical count and changes views without inventing filter values', () => {
  const { patch } = setup()
  expect(screen.getByRole('status')).toHaveTextContent('2,030 items')
  const menu = openMenu('Media type')
  expect(menu.getByRole('button', { name: 'All media' })).toHaveAttribute('aria-pressed', 'true')
  const views = [
    { name: 'Photos', view: 'images', count: 2000 },
    { name: 'Videos', view: 'videos', count: 20 },
    { name: 'Audio', view: 'audio', count: 10 },
    { name: 'Files', view: 'files', count: 12 },
    { name: 'All media', view: undefined, count: 2030 },
  ]
  for (const view of views) {
    const button = menu.getByRole('button', { name: view.name })
    expect(button.textContent?.replaceAll(',', '')).toContain(String(view.count))
    fireEvent.click(button)
    expect(patch().view).toBe(view.view)
  }
})

test('applies choices to the latest address and preserves the known count while loading', () => {
  const { patch, rerender } = setup({ view: 'videos' }, true)
  expect(screen.getByRole('img', { name: 'Updating media' })).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('2,030 items')
  const kinds = openMenu('Media type')
  expect(kinds.getByRole('button', { name: 'Videos' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(kinds.getByRole('button', { name: 'Files' }))
  expect(patch({ view: 'videos', fav: 1 })).toMatchObject({ view: ['videos', 'files'], fav: 1 })
  expect(patch({ view: ['videos', 'files'] })).toMatchObject({ view: 'videos' })
  fireEvent.click(kinds.getByRole('button', { name: 'All media' }))
  expect(patch({ view: ['videos', 'audio'], tag: '2024' })).toMatchObject({
    view: undefined,
    tag: '2024',
  })
  const status = openMenu('Status')
  expect(status.queryByRole('button', { name: 'Locked' })).not.toBeInTheDocument()
  fireEvent.click(status.getByRole('button', { name: 'Unseen' }))
  expect(patch({ fav: 1 })).toMatchObject({ unseen: 1, fav: undefined })
  fireEvent.click(openMenu('Status').getByRole('button', { name: 'Favorites' }))
  expect(patch({ unseen: 1 })).toMatchObject({ fav: 1, unseen: undefined })
  const order = screen.getByRole('combobox', { name: 'Sort order' })
  fireEvent.change(order, { target: { value: 'oldest' } })
  expect(patch()).toEqual({ order: 'oldest' })
  rerender({ unseen: 1, fav: 1, order: 'oldest' })
  expect(screen.queryByRole('img', { name: 'Updating media' })).not.toBeInTheDocument()
  expect(order).toHaveValue('oldest')
  const legacy = openMenu('Status')
  for (const name of ['Favorites', 'Unseen'])
    expect(legacy.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(legacy.getByRole('button', { name: 'Any status' }))
  expect(patch({ fav: 1, unseen: 1 })).toMatchObject({ fav: undefined, unseen: undefined })
  fireEvent.click(screen.getByRole('button', { name: 'Remove Favorites' }))
  expect(patch({ unseen: 1, fav: 1 })).toMatchObject({ fav: undefined, unseen: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Remove Unseen' }))
  expect(patch({ unseen: 1 })).toMatchObject({ unseen: undefined })
  fireEvent.change(order, { target: { value: 'newest' } })
  expect(patch()).toEqual({ order: undefined })
})

test('multi-select tags can be removed alone or with all active filters', () => {
  const previous: MediaSearch = { view: ['audio', 'files'], tag: ['2024', 'drawing'], fav: 1 }
  const { patch } = setup(previous)
  const tags = openMenu('Tags')
  fireEvent.click(tags.getByRole('button', { name: 'drawing' }))
  expect(patch({ tag: '2024' })).toMatchObject({ tag: ['2024', 'drawing'] })
  fireEvent.click(tags.getByRole('button', { name: 'All tags' }))
  expect(patch(previous)).toMatchObject({ tag: undefined, view: previous.view, fav: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Remove 2024' }))
  expect(patch(previous)).toMatchObject({ tag: 'drawing', view: previous.view, fav: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Remove Files' }))
  expect(patch(previous)).toMatchObject({ view: 'audio', tag: previous.tag, fav: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(patch(previous)).toEqual({
    view: undefined,
    tag: undefined,
    unseen: undefined,
    fav: undefined,
  })
})
