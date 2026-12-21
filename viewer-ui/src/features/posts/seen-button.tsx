import { Check, CircleCheck, type LucideIcon } from 'lucide-react'

import { cn } from '@/ui-kit/cn'

type SeenButtonProps = { seen: boolean; pending: boolean; onToggle: () => void }
type SeenLook = { label: string; action: string; icon: LucideIcon; className: string }

function seenLook(seen: boolean): SeenLook {
  if (seen) {
    return {
      label: 'Seen',
      action: 'Mark as unseen',
      icon: CircleCheck,
      className: 'bg-secondary text-muted-foreground hover:bg-muted',
    }
  }
  return {
    label: 'Mark as seen',
    action: 'Mark as seen',
    icon: Check,
    className: 'bg-primary text-primary-foreground hover:bg-primary/90',
  }
}

export function SeenButton({ seen, pending, onToggle }: SeenButtonProps) {
  const look = seenLook(seen)
  const Icon = look.icon
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={pending}
      aria-label={look.action}
      aria-pressed={seen}
      aria-keyshortcuts="s"
      title={`${look.action} (S)`}
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-1.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-wait disabled:opacity-50 @max-[366px]/main:gap-1 @max-[366px]/main:px-1 @max-[366px]/main:text-xs @2xl/main:min-h-8 @2xl/main:px-3 @2xl/main:text-[12.5px]',
        look.className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      <span className="@2xl/main:hidden">{look.action}</span>
      <span className="hidden @2xl/main:inline">{look.label}</span>
      <kbd
        aria-hidden="true"
        className="hidden rounded border border-current px-1 font-sans text-[11px] leading-4 @2xl/main:inline"
      >
        S
      </kbd>
    </button>
  )
}
