import {
  mediaSections,
  mediaSectionHeight,
  type MediaSectionRow,
} from '@/features/media/model/media-layout'
import type { MediaItem } from '@/library/model/api.gen'

type MediaListRow = { kind: 'item'; item: MediaItem } | MediaSectionRow

export function mediaListRows(items: readonly MediaItem[], missing: number): MediaListRow[] {
  return mediaSections(items, missing, (group) =>
    group.map((item) => ({ kind: 'item' as const, item })),
  )
}

export function mediaListRowHeight(row: MediaListRow, height: number): number {
  return row.kind === 'item' ? height : mediaSectionHeight(row)
}

export function mediaListRowKey(row: MediaListRow): string {
  return row.kind === 'item' ? `item:${row.item.id}` : `section:${row.kind}`
}
