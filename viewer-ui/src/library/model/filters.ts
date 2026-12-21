import type { MediaViewCounts, PostFilters, StatusCounts } from '@/library/model/api.gen'
import { appendChoices, parseChoices } from '@/library/model/url-search'

export type Kind = Exclude<keyof MediaViewCounts, 'all'>
export type Status = Exclude<keyof StatusCounts, 'all'>
export type Order = PostFilters['order']
export const KINDS = ['videos', 'images', 'files', 'audio'] as const satisfies readonly Kind[]

/** Post filters in the address. Missing values use the API defaults. */
export type Filters = {
  q?: string | undefined
  kind?: Kind | Kind[] | undefined
  unseen?: 1 | undefined
  fav?: 1 | undefined
  tag?: string | string[] | undefined
  locked?: 1 | undefined
  incomplete?: 1 | undefined
  order?: Exclude<Order, 'newest'> | undefined
}

export function flag(value: unknown): 1 | undefined {
  if (value === 1 || value === true || value === '1') return 1
  return undefined
}

export function literalText(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

export function parseKinds(value: unknown) {
  return parseChoices(value, (item) => KINDS.find((kind) => kind === item))
}

export function statusPatch(key: Status | undefined): Filters {
  return {
    unseen: key === 'unseen' ? 1 : undefined,
    fav: key === 'fav' ? 1 : undefined,
    locked: key === 'locked' ? 1 : undefined,
    incomplete: key === 'incomplete' ? 1 : undefined,
  }
}

/** Ignore malformed filters and unrelated parameters without coercing objects. */
export function parseFilters(search: Record<string, unknown>): Filters {
  return {
    q: literalText(search.q),
    kind: parseKinds(search.kind),
    unseen: flag(search.unseen),
    fav: flag(search.fav),
    tag: parseChoices(search.tag, literalText),
    locked: flag(search.locked),
    incomplete: flag(search.incomplete),
    order: search.order === 'oldest' ? 'oldest' : undefined,
  }
}

/** Explicit undefined keys clear filters retained by route search inheritance. */
export const NO_FILTERS: Filters = {
  q: undefined,
  kind: undefined,
  unseen: undefined,
  fav: undefined,
  tag: undefined,
  locked: undefined,
  incomplete: undefined,
  order: undefined,
}

export function hasFilters(filters: Filters): boolean {
  return Boolean(
    filters.q ||
    filters.kind ||
    filters.unseen ||
    filters.fav ||
    filters.tag ||
    filters.locked ||
    filters.incomplete ||
    filters.order,
  )
}

/** Supply every generated API field for stable query keys and request behavior. */
export function toPostFilters(filters: Filters): PostFilters {
  return {
    q: filters.q ?? '',
    kind: filters.kind ?? null,
    unseen: filters.unseen === 1,
    fav: filters.fav === 1,
    tag: filters.tag || null,
    locked: filters.locked === 1,
    incomplete: filters.incomplete === 1,
    order: filters.order ?? 'newest',
  }
}

/** API flags are 0/1; omitted fields keep their default values. */
export function filtersSearchParams(filters: Filters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.q) params.set('q', filters.q)
  appendChoices(params, 'kind', filters.kind)
  if (filters.unseen === 1) params.set('unseen', '1')
  if (filters.fav === 1) params.set('fav', '1')
  appendChoices(params, 'tag', filters.tag)
  if (filters.locked === 1) params.set('locked', '1')
  if (filters.incomplete === 1) params.set('incomplete', '1')
  if (filters.order) params.set('order', filters.order)
  return params
}
