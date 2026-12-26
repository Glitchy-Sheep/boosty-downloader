import type { MediaFilters, MediaPage, MediaViewCounts } from '@/library/model/api.gen'
import { flag, literalText, parseKinds, type Kind } from '@/library/model/filters'
import { appendChoices, parseChoices } from '@/library/model/url-search'

type MediaView = keyof MediaViewCounts
export const MEDIA_VIEWS = [
  'all',
  'images',
  'videos',
  'audio',
  'files',
] as const satisfies readonly MediaView[]

/** Fullscreen selection belongs to the address, not the media-list query. */
export type MediaSearch = {
  view?: Kind | Kind[] | undefined
  tag?: string | string[] | undefined
  order?: 'oldest' | undefined
  unseen?: 1 | undefined
  fav?: 1 | undefined
  open?: string | undefined
}

export type MediaFilterUpdate = MediaSearch | ((previous: MediaSearch) => MediaSearch)

/** While viewing a filtered slideshow, a mark updates the heart without removing the slide. */
export function holdsMediaList(search: MediaSearch, page: MediaPage | undefined): boolean {
  if (!search.open || (!search.fav && !search.unseen)) return false
  return Boolean(
    page?.items.some(
      ({ id, kind }) => id === search.open && (kind === 'images' || kind === 'videos'),
    ),
  )
}

export const NO_MEDIA_FILTERS: MediaSearch = {
  view: undefined,
  tag: undefined,
  order: undefined,
  unseen: undefined,
  fav: undefined,
  open: undefined,
}

export function parseMediaSearch(search: Record<string, unknown>): MediaSearch {
  return {
    view: parseKinds(search.view),
    tag: parseChoices(search.tag, literalText),
    order: search.order === 'oldest' ? 'oldest' : undefined,
    unseen: flag(search.unseen),
    fav: flag(search.fav),
    open: typeof search.open === 'string' && search.open ? search.open : undefined,
  }
}

export function toMediaFilters(search: MediaSearch): MediaFilters {
  return {
    view: search.view ?? 'all',
    tag: search.tag ?? null,
    order: search.order ?? 'newest',
    unseen: search.unseen === 1,
    fav: search.fav === 1,
  }
}

export function mediaSearchParams(search: MediaSearch): URLSearchParams {
  const params = new URLSearchParams()
  appendChoices(params, 'view', search.view)
  appendChoices(params, 'tag', search.tag)
  if (search.order) params.set('order', search.order)
  if (search.unseen === 1) params.set('unseen', '1')
  if (search.fav === 1) params.set('fav', '1')
  return params
}
