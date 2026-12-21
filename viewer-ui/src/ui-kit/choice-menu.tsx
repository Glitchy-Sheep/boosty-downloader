import { Check, ChevronDown, Search } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'

interface Choice<T extends string> {
  value: T
  label: string
  icon?: ReactNode
  count: number | undefined
  text?: string
}

type ChoiceMenuProps<T extends string> = {
  label: string
  icon: ReactNode
  all: string
  total: number | undefined
  choices: Choice<T>[]
  selected: T[]
  multiple?: boolean
  search?: { label: string; empty: string }
  align: 'start' | 'center' | 'end'
  open: boolean
  onOpenChange: (open: boolean) => void
  onChoose: (choice: T | undefined) => void
  triggerRef: Ref<HTMLButtonElement>
  notice?: ReactNode
  loading: boolean
}

const MOVEMENT = new Set(['Home', 'End', 'ArrowDown', 'ArrowUp'])

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (!MOVEMENT.has(event.key)) return
  const editing = event.target instanceof HTMLInputElement
  if (editing && (event.key === 'Home' || event.key === 'End')) return
  event.preventDefault()
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
  )
  const index = items.findIndex((item) => item === event.target)
  const last = items.length - 1
  const next = {
    Home: 0,
    End: last,
    ArrowUp: index <= 0 ? last : index - 1,
    ArrowDown: index === last ? 0 : index + 1,
  }[event.key]
  if (next !== undefined) items[next]?.focus()
}

export function ChoiceMenu<T extends string>({
  label,
  icon,
  all,
  total,
  choices,
  selected,
  multiple,
  search,
  align,
  open,
  onOpenChange,
  onChoose,
  triggerRef,
  notice,
  loading,
}: ChoiceMenuProps<T>) {
  const [query, setQuery] = useState('')
  const term = query.trim().replace(/^#/, '').toLowerCase()
  const matches = term ? choices.filter(({ label }) => label.toLowerCase().includes(term)) : choices
  const results = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const last = useRef(false)
  if (!open && query) setQuery('')
  const choose = (value: T | undefined) => {
    onChoose(value)
    if (!multiple || value === undefined) onOpenChange(false)
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        ref={triggerRef}
        aria-label={label}
        className="choice-trigger"
        data-filtered={selected.length > 0}
        onKeyDown={(event) => {
          if (!MOVEMENT.has(event.key)) return
          event.preventDefault()
          last.current = event.key === 'ArrowUp' || event.key === 'End'
          onOpenChange(true)
        }}
      >
        {icon}
        {label}
        <ChevronDown aria-hidden="true" size={12} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-library-picker=""
          aria-label={label}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="choice-menu"
          data-single={!multiple}
          onOpenAutoFocus={(event) => {
            if (last.current && !search) {
              event.preventDefault()
              results.current?.querySelector<HTMLButtonElement>('button:last-child')?.focus()
            }
            last.current = false
          }}
          onCloseAutoFocus={(event) => {
            // A shortcut may have moved focus before the menu restores it.
            if (document.activeElement !== document.body) event.preventDefault()
          }}
          onEscapeKeyDown={(event) => {
            if (!query) return
            event.preventDefault()
            setQuery('')
            input.current?.focus()
          }}
          onKeyDown={moveFocus}
        >
          {search && (
            <div className="relative mx-[3px] mt-[3px] mb-1.5 flex items-center">
              <Search
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 text-muted-foreground"
              />
              <input
                ref={input}
                type="search"
                autoComplete="off"
                aria-label={search.label}
                placeholder={`${search.label}...`}
                value={query}
                className="h-8 min-w-0 flex-1 rounded-[6px] border border-(--post-field-border) bg-background pr-2.5 pl-8 text-foreground outline-none focus:border-primary"
                onChange={(event) => {
                  setQuery(event.target.value)
                  results.current?.scrollTo?.(0, 0)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || !term) return
                  event.preventDefault()
                  if (matches[0]) choose(matches[0].value)
                  event.currentTarget.select()
                }}
              />
            </div>
          )}
          <div
            role="group"
            aria-label={label}
            aria-busy={loading}
            ref={results}
            className="min-h-0 overflow-y-auto"
          >
            {!term && (
              <>
                <ChoiceButton
                  label={all}
                  count={total}
                  pressed={!selected.length}
                  onChoose={() => choose(undefined)}
                />
                <div className="mx-[5px] my-1 h-px bg-(--post-filter-line)" />
              </>
            )}
            {matches.map((choice) => (
              <ChoiceButton
                key={choice.value}
                {...choice}
                pressed={selected.includes(choice.value)}
                onChoose={() => choose(choice.value)}
              />
            ))}
            {search && term && !matches.length && !loading && (
              <p role="status" className="px-2 py-3.5 text-center text-muted-foreground">
                {search.empty}
              </p>
            )}
          </div>
          {notice}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function ChoiceButton({
  label,
  count,
  text,
  icon,
  pressed,
  onChoose,
}: Omit<Choice<string>, 'value'> & { pressed: boolean; onChoose: () => void }) {
  const countId = useId()
  return (
    <button
      type="button"
      className="choice-option"
      aria-label={label}
      aria-describedby={count === undefined ? undefined : countId}
      aria-pressed={pressed}
      onClick={onChoose}
    >
      <span className="choice-check" aria-hidden="true">
        {pressed && <Check size={12} strokeWidth={2.5} />}
      </span>
      {icon}
      <span className="min-w-0 [overflow-wrap:anywhere]">{text ?? label}</span>
      <span id={countId} className="ml-auto text-[11.5px] tabular-nums">
        {count?.toLocaleString('en-US')}
      </span>
    </button>
  )
}
