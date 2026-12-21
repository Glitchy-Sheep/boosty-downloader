import { FILE_GLYPHS } from '@/features/files/file-glyphs'
import type { MediaItem } from '@/library/model/api.gen'
import { fileBadge, fileTypeLabel } from '@/library/model/file-presentation'
import { cn } from '@/ui-kit/cn'

type FileTypeIconProps = { type: MediaItem['file_type']; name: string; className?: string }

export function FileTypeIcon({ type, name, className }: FileTypeIconProps) {
  const { color, path } = FILE_GLYPHS[type]
  const badge = fileBadge(name, type)
  const width = badge.length === 4 ? 34 : 29
  return (
    <svg
      role="img"
      aria-label={fileTypeLabel(type)}
      data-page-generated="true"
      className={cn('size-9 shrink-0 select-none', className)}
      viewBox="0 0 36 36"
      fill={color}
    >
      <path d={path} transform="translate(7.5 -0.5)" />
      <rect x={(36 - width) / 2} y="21" width={width} height="13" rx="3" />
      <text
        aria-hidden="true"
        x="18"
        y="31"
        fill="#111620"
        textAnchor="middle"
        fontSize="9.5"
        fontWeight="800"
      >
        {badge}
      </text>
    </svg>
  )
}
