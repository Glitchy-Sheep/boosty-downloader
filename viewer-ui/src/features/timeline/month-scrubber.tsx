import { ChevronDown } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useContext, useEffect, useRef, useState } from 'react'

import { monthsByYear, type MonthTarget } from '@/features/timeline/model/timeline'
import { formatMonthName } from '@/library/model/dates'
import { formatCount } from '@/library/ui/format'
import { dismissLayerOnEscape } from '@/ui-kit/keyboard-layer'
import { TooltipActive } from '@/ui-kit/tooltip-activity'

type MonthScrubberProps = {
  month: MonthTarget
  months: readonly MonthTarget[]
  currentKey: string | undefined
  disabled: boolean
  onMonth: (month: MonthTarget) => void
}

/** The visible month header doubles as the jump control. */
export function MonthScrubber({
  month,
  months,
  currentKey,
  disabled,
  onMonth,
}: MonthScrubberProps) {
  const active = useContext(TooltipActive)
  const [open, setOpen] = useState(false)
  const header = useRef<HTMLHeadingElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLDivElement>(null)
  const jumped = useRef(false)
  const entering = useRef(false)
  const keyboard = useRef(false)
  if (open && (!active || disabled)) setOpen(false)
  useEffect(() => {
    if (!open) return
    const list = header.current?.closest('[data-post-list]')
    if (!list) return
    const initial = list.scrollTop
    const close = (): void => {
      if (initial !== list.scrollTop) {
        jumped.current = true
        setOpen(false)
      }
    }
    list.addEventListener('scroll', close)
    return () => list.removeEventListener('scroll', close)
  }, [open])
  return (
    <h2
      ref={header}
      data-month={month.key}
      data-pinned={month.key === currentKey}
      className="h-full"
    >
      <DropdownMenu.Root
        open={open}
        modal={false}
        onOpenChange={(next) => {
          entering.current = next
          keyboard.current = false
          if (next) jumped.current = false
          setOpen(next)
        }}
      >
        <DropdownMenu.Trigger
          aria-label={`Jump to month, ${month.label} (${formatCount(month.count)})`}
          disabled={disabled}
          className="post-month"
        >
          <span>{month.label}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span className="ml-auto text-xs font-medium text-muted-foreground tabular-nums">
            {formatCount(month.count)}
          </span>
        </DropdownMenu.Trigger>
        {open && (
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              data-library-picker=""
              aria-label="Jump to month"
              aria-labelledby={undefined}
              loop
              align="start"
              alignOffset={12}
              sideOffset={4}
              collisionPadding={8}
              onFocusCapture={(event) => {
                if (!entering.current || !current.current || !options.current) return
                entering.current = false
                event.stopPropagation()
                const option = current.current
                const viewport = options.current
                viewport.scrollTop =
                  option.offsetTop - (viewport.clientHeight - option.offsetHeight) / 2
                option.focus({ preventScroll: true })
              }}
              onCloseAutoFocus={(event) => {
                if (jumped.current || !active) event.preventDefault()
              }}
              onKeyDownCapture={(event) => dismissLayerOnEscape(event, () => setOpen(false))}
              className="post-month-menu"
            >
              <DropdownMenu.Label className="pt-0.5 pb-2 text-center text-xs font-medium text-muted-foreground">
                Jump to month
              </DropdownMenu.Label>
              <div
                ref={options}
                className="post-month-options"
                onKeyDownCapture={() => {
                  keyboard.current = true
                }}
                onPointerMoveCapture={() => {
                  keyboard.current = false
                }}
                onFocus={(event) => {
                  if (keyboard.current) event.target.scrollIntoView({ block: 'nearest' })
                }}
              >
                {monthsByYear(months).map(([year, targets]) => (
                  <div key={year} role="group" aria-label={year}>
                    <div className="post-month-year" aria-hidden="true">
                      {year}
                    </div>
                    {targets.map((target) => (
                      <DropdownMenu.Item
                        key={target.key}
                        ref={target.key === month.key ? current : undefined}
                        data-target-month={target.key}
                        aria-label={`${target.label} (${formatCount(target.count)})`}
                        aria-current={target.key === month.key}
                        textValue={target.label}
                        onSelect={() => {
                          jumped.current = true
                          onMonth(target)
                        }}
                      >
                        {formatMonthName(target.key)}
                        <span className="ml-auto text-xs tabular-nums">
                          {formatCount(target.count)}
                        </span>
                      </DropdownMenu.Item>
                    ))}
                  </div>
                ))}
              </div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        )}
      </DropdownMenu.Root>
    </h2>
  )
}
