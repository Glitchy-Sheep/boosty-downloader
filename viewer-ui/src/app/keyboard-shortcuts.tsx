import { Keyboard, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'

import { dismissLayerOnEscape } from '@/ui-kit/keyboard-layer'
import { acceptsLibraryShortcut } from '@/ui-kit/keyboard-shortcut'

const SHORTCUTS = [
  ['Next / previous post', 'J', 'K'],
  ['Search posts', '/'],
  ['Show or hide the sidebar', '['],
  ['Mark post seen / unseen', 'S'],
  ['Select a range of posts', 'Shift'],
  ['Toggle favorite', 'F'],
  ['Previous / next in a viewer', '←', '→'],
  ['Close a viewer or menu', 'Esc'],
  ['Show this list', '?'],
] as const

const KEY =
  'inline-grid h-[22px] min-w-[22px] place-items-center rounded-[6px] border border-b-2 border-(--control-border) bg-background px-1.5 font-sans text-xs leading-none font-semibold'

export function KeyboardShortcuts() {
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || !(event.key === '?' || (event.code === 'Slash' && event.shiftKey))) return
      if (!acceptsLibraryShortcut(event, document, panel.current)) return
      event.preventDefault()
      setOpen((current) => !current)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        aria-keyshortcuts="?"
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts (?)"
        className="ml-auto flex h-11 w-7 shrink-0 items-center justify-center gap-2 rounded-lg text-[13px] font-medium whitespace-nowrap outline-none hover:bg-popover focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-popover md:h-[34px] md:w-auto md:px-2.5"
      >
        <Keyboard aria-hidden="true" size={18} />
        <span className="max-[821px]:hidden">Keyboard shortcuts</span>
        <kbd
          className={`${KEY} max-md:hidden border-(--post-filter-outline)! bg-primary-soft! text-(--post-filter-active)`}
        >
          ?
        </kbd>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[90] bg-linear-[to_bottom,transparent_48px,#0005_48px] md:bg-linear-[to_bottom,transparent_56px,#0005_56px]"
        />
        <Dialog.Content
          ref={panel}
          onKeyDownCapture={(event) => dismissLayerOnEscape(event, () => setOpen(false))}
          aria-describedby={undefined}
          className="fixed top-[54px] right-3 z-[90] max-h-[calc(100dvh-66px)] w-[min(440px,100%-24px)] overflow-y-auto overscroll-contain rounded-[14px] border bg-card p-[15px] shadow-[0_20px_50px_#0006] outline-none md:top-[62px] md:right-4 md:max-h-[calc(100dvh-74px)] md:px-[21px] md:pt-[19px] md:pb-[11px]"
        >
          <div className="flex h-8 items-center justify-between md:h-[23px]">
            <Dialog.Title className="text-[15px] font-semibold">Keyboard shortcuts</Dialog.Title>
            <Dialog.Close
              aria-label="Close keyboard shortcuts"
              className="-mr-[7px] grid size-9 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:size-7"
            >
              <X size={16} aria-hidden="true" />
            </Dialog.Close>
          </div>
          <dl className="mt-1.5 text-[13px] md:mt-3 md:text-[13.5px]">
            {SHORTCUTS.map(([description, ...keys]) => (
              <div
                key={description}
                className="grid min-h-10 grid-cols-[96px_1fr] items-center md:min-h-[38px]"
              >
                <dt className="col-start-2">{description}</dt>
                <dd className="col-start-1 row-start-1 flex items-center gap-1 text-xs">
                  {keys.map((key) => (
                    <kbd key={key} className={KEY}>
                      {key}
                    </kbd>
                  ))}
                  {keys[0] === 'Shift' && ' + click'}
                </dd>
              </div>
            ))}
          </dl>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
