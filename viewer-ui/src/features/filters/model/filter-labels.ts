import type { PostFilters } from '@/library/model/api.gen'
import type { Kind, Status } from '@/library/model/filters'
import { choices } from '@/library/model/url-search'

export const KIND_LABELS: Record<Kind, string> = {
  videos: 'Videos',
  images: 'Photos',
  files: 'Files',
  audio: 'Audio',
}

export const STATUS_LABELS: Record<Status, string> = {
  unseen: 'Unseen',
  fav: 'Favorites',
  locked: 'Locked',
  incomplete: 'Not fully downloaded',
}

/** A leading hash belongs to the saved tag. Never add a second one for display. */
export function tagText(value: string) {
  return value.startsWith('#') ? value : `#${value}`
}

export function filterSummary(filters: PostFilters) {
  const labels = []
  if (filters.q) labels.push(`Search: ${filters.q}`)
  for (const kind of choices(filters.kind ?? undefined)) labels.push(KIND_LABELS[kind])
  if (filters.unseen) labels.push(STATUS_LABELS.unseen)
  if (filters.fav) labels.push(STATUS_LABELS.fav)
  for (const tag of choices(filters.tag ?? undefined)) labels.push(tagText(tag))
  if (filters.locked) labels.push(STATUS_LABELS.locked)
  if (filters.incomplete) labels.push(STATUS_LABELS.incomplete)
  return labels.length ? labels : ['All posts']
}
