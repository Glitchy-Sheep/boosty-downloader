import type { MediaItem } from '@/library/model/api.gen'
import { fileKind, fileNameOnDisk } from '@/library/model/file-presentation'
import { formatSize } from '@/library/ui/format'

export function fileMetadata(item: MediaItem): string {
  return `${fileKind(fileNameOnDisk(item), item.file_type)} · ${formatSize(item.size)}`
}
