import { Check, EyeOff } from 'lucide-react'
import { useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent } from 'react'

import type { MenuAnchor, PostSelection } from '@/features/timeline/hooks/use-post-selection'
import { isPostUnread } from '@/library/marks/post-marks'

type SelectionMenuProps = {
  anchor: MenuAnchor
  selection: PostSelection
}

function placeMenu(menu: HTMLElement, { trigger, point }: MenuAnchor): void {
  const panel = menu.offsetParent ?? menu.parentElement!
  const bounds = panel.getBoundingClientRect()
  const opener = trigger.getBoundingClientRect()
  const left = (point?.x ?? opener.right - menu.offsetWidth) - bounds.left
  const below = (point?.y ?? opener.bottom + 5) - bounds.top
  const above = (point?.y ?? opener.top - 5) - bounds.top - menu.offsetHeight
  const top = below + menu.offsetHeight > bounds.height - 6 ? above : below
  menu.style.left = `${Math.max(6, Math.min(left, bounds.width - menu.offsetWidth - 8))}px`
  menu.style.top = `${Math.max(6, top)}px`
}

function navigateMenu(event: KeyboardEvent<HTMLDivElement>, close: () => void): void {
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const index = buttons.findIndex((button) => button === event.target)
  const positions: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: buttons.length - 1,
  }
  const position = positions[event.key]
  if (position === undefined && event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Escape') close()
  else buttons[(position! + buttons.length) % buttons.length]?.focus()
}

/** One menu serves both the toolbar and rows that may leave the virtual viewport. */
export function SelectionMenu({ anchor, selection }: SelectionMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const dismiss = useEffectEvent(() => selection.closeMenu())
  useLayoutEffect(() => {
    const menu = ref.current!
    placeMenu(menu, anchor)
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    const outside = (event: Event): void => {
      if (!(event.target instanceof Node)) return
      if (!menu.contains(event.target) && !anchor.trigger.contains(event.target)) dismiss()
    }
    const resize = (): void => dismiss()
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('resize', resize)
    }
  }, [anchor])

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label="Selected posts"
      className="post-selection-menu"
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) =>
        navigateMenu(event, () => {
          selection.closeMenu()
          anchor.trigger.focus({ preventScroll: true })
        })
      }
    >
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        disabled={selection.blocked || !selection.selected.some(isPostUnread)}
        onClick={() => selection.mark(true)}
      >
        <Check aria-hidden="true" />
        Mark as seen
      </button>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        disabled={selection.blocked || !selection.selected.some((post) => !isPostUnread(post))}
        onClick={() => selection.mark(false)}
      >
        <EyeOff aria-hidden="true" />
        Mark as unseen
      </button>
    </div>
  )
}
