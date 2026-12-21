import type { MediaItem, MediaPage, MediaPost } from '@/library/model/api.gen'

export type MediaSectionRow = {
  kind: 'missing' | 'removed'
  count: number
  first: boolean
}
type MediaTileRow = { kind: 'tiles'; items: readonly MediaItem[]; key: string }
type MediaFileRow = { kind: 'file'; item: MediaItem; key: string }
type MediaGridRow = MediaTileRow | MediaFileRow | MediaSectionRow
export type MediaGridLayout = {
  rows: readonly MediaGridRow[]
  columns: number
  tile: number
  gap: number
}
export type MediaGridAnchor =
  | { kind: 'tiles'; id: string; fraction: number }
  | { kind: 'file'; id: string; fraction: number }
  | { kind: 'missing' | 'removed'; fraction: number }

export const FILE_ROW_HEIGHT = 64
const TILE_TARGET = 190
const MIN_COLUMNS = 3
const MAX_COLUMNS = 8

export function mediaPost(page: MediaPage, item: MediaItem): MediaPost {
  const post = page.posts[item.post_id]
  if (!post) throw new Error(`Missing post metadata for media ${item.id}`)
  return post
}

/** A file occupies its own row, even between two tiles from the same post. */
function contentRows(items: readonly MediaItem[], columns: number) {
  const rows: (MediaTileRow | MediaFileRow)[] = []
  let tiles: MediaItem[] | null = null
  for (const item of items) {
    if (item.kind === 'files') {
      rows.push({ kind: 'file', item, key: `file:${item.id}` })
      tiles = null
    } else if (!tiles || tiles.length === columns) {
      tiles = [item]
      rows.push({ kind: 'tiles', items: tiles, key: `tiles:${item.id}` })
    } else {
      tiles.push(item)
    }
  }
  return rows
}

export function mediaGridRows(
  items: readonly MediaItem[],
  columns: number,
  missing: number,
): MediaGridRow[] {
  return mediaSections(items, missing, (group) => contentRows(group, columns))
}

/** Both layouts show the missing note before copies removed from their posts. */
export function mediaSections<Row>(
  items: readonly MediaItem[],
  missing: number,
  rowsFor: (group: readonly MediaItem[]) => Row[],
): (Row | MediaSectionRow)[] {
  const firstRemoved = items.findIndex((item) => item.removed)
  const split = firstRemoved < 0 ? items.length : firstRemoved
  const rows: (Row | MediaSectionRow)[] = rowsFor(firstRemoved < 0 ? items : items.slice(0, split))
  if (missing > 0) rows.push({ kind: 'missing', count: missing, first: split === 0 })
  if (firstRemoved < 0) return rows
  rows.push({ kind: 'removed', count: items.length - split, first: split === 0 })
  return rows.concat(rowsFor(items.slice(split)))
}

export function mediaSectionHeight(row: MediaSectionRow): number {
  switch (row.kind) {
    case 'missing':
      return 56
    case 'removed':
      return row.first ? 68 : 92
  }
}

export function mediaRowHeight(row: MediaGridRow, layout: MediaGridLayout): number {
  if (row.kind === 'tiles') return layout.tile + layout.gap
  if (row.kind === 'file') return FILE_ROW_HEIGHT
  return mediaSectionHeight(row)
}

export function mediaGridLayout(
  items: readonly MediaItem[],
  missing: number,
  width: number,
): MediaGridLayout {
  const columns = Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.round(width / TILE_TARGET)))
  const gap = width < 640 ? 2 : 4
  const tile = width > 0 ? Math.max(1, (width - gap * (columns - 1)) / columns) : TILE_TARGET
  return { rows: mediaGridRows(items, columns, missing), columns, tile, gap }
}

/** Anchor the first row with a whole visible pixel, keeping its hidden fraction. */
export function mediaAnchorAt(layout: MediaGridLayout, top: number): MediaGridAnchor | null {
  if (top <= 0) return null
  let start = 0
  for (const row of layout.rows) {
    const height = mediaRowHeight(row, layout)
    if (start + height > top + 1) {
      const fraction = Math.max(0, (top - start) / height)
      if (row.kind === 'file') return { kind: 'file', id: row.item.id, fraction }
      if (row.kind !== 'tiles') return { kind: row.kind, fraction }
      const first = row.items[0]
      return first ? { kind: 'tiles', id: first.id, fraction } : null
    }
    start += height
  }
  return null
}

export function mediaAnchorTop(layout: MediaGridLayout, anchor: MediaGridAnchor): number | null {
  let top = 0
  for (const row of layout.rows) {
    const height = mediaRowHeight(row, layout)
    if (matchesAnchor(row, anchor)) return top + anchor.fraction * height
    top += height
  }
  return null
}

function matchesAnchor(row: MediaGridRow, anchor: MediaGridAnchor): boolean {
  if (anchor.kind === 'file') return row.kind === 'file' && row.item.id === anchor.id
  if (anchor.kind === 'tiles')
    return row.kind === 'tiles' && row.items.some((item) => item.id === anchor.id)
  return row.kind === anchor.kind
}

export function mediaRowIndex(layout: MediaGridLayout, id: string): number {
  return layout.rows.findIndex(
    (row) => row.kind === 'tiles' && row.items.some((item) => item.id === id),
  )
}
