import { Heart } from 'lucide-react'

import { cn } from '@/ui-kit/cn'

type FavoriteButtonProps = {
  favorite: boolean
  pending: boolean
  onToggle: () => void
  className?: string
  iconClassName?: string
  shortcut?: boolean
  showLabel?: boolean
  postTitle?: string
}

export function FavoriteButton({
  favorite,
  pending,
  onToggle,
  className,
  iconClassName,
  shortcut = false,
  showLabel = false,
  postTitle,
}: FavoriteButtonProps) {
  const label = favorite ? 'Remove from favorites' : 'Add to favorites'
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={pending}
      aria-label={postTitle ? `${label} · ${postTitle}` : label}
      aria-pressed={favorite}
      aria-keyshortcuts={shortcut ? 'f' : undefined}
      title={shortcut ? `${label} (F)` : label}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg text-muted-foreground outline-none transition-colors hover:text-rose-500 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-wait disabled:opacity-50',
        favorite && 'text-(--favorite)',
        className,
      )}
    >
      <Heart
        aria-hidden="true"
        className={cn('size-4', iconClassName)}
        fill={favorite ? 'currentColor' : 'none'}
      />
      {showLabel && (
        <span className="text-foreground @2xl/main:hidden">
          {favorite ? 'In favorites' : 'Favorite'}
        </span>
      )}
    </button>
  )
}
