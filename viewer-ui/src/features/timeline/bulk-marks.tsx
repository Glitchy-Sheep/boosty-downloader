import { CheckCheck, ChevronDown, LoaderCircle } from 'lucide-react'
import { Dialog, DropdownMenu } from 'radix-ui'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { filterSummary } from '@/features/filters'
import { useBulkMarks, type BulkMarkSelection } from '@/features/timeline/hooks/use-bulk-marks'
import { wouldChangeSeen } from '@/library/marks/post-marks'
import type { BulkMarksProgressResponse, PostFilters, PostList } from '@/library/model/api.gen'
import { toPostFilters, type Filters } from '@/library/model/filters'
import { formatCount, plural } from '@/library/ui/format'
import { dismissLayerOnEscape } from '@/ui-kit/keyboard-layer'
import { useTabActive } from '@/ui-kit/tab-activity'

type BulkMarksProps = {
  author: string
  filters: Filters
  posts: PostList | undefined
  disabled: boolean
  showTrigger?: boolean
}
type Confirmation = {
  kind: 'confirmation'
  selection: BulkMarkSelection
  remainingCount: number | null
  repair: boolean
}
type BulkDialog = Confirmation | { kind: 'operation' } | null
type BulkController = ReturnType<typeof useBulkMarks>

const BUTTON =
  'inline-flex min-h-7 items-center justify-center gap-1.5 rounded-md border px-2 text-[12px] font-medium whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'
const MENU_ITEM =
  'cursor-default rounded-sm px-2.5 py-2 text-[13px] outline-none data-highlighted:bg-muted data-highlighted:text-primary data-disabled:opacity-50'

/** Keep the same posts through confirmation, background sync and retries. */
export function BulkMarks({
  author,
  filters,
  posts,
  disabled,
  showTrigger = true,
}: BulkMarksProps) {
  const active = useTabActive()
  const bulk = useBulkMarks(author)
  const [dialog, setDialog] = useState<BulkDialog>(null)
  const focusReturn = useRef({ active: false, dialog: false })
  useLayoutEffect(() => {
    focusReturn.current = { active, dialog: dialog !== null }
    return () => {
      focusReturn.current = { active: false, dialog: false }
    }
  }, [active, dialog])
  if (!active && dialog !== null) setDialog(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const dialogKind = dialog?.kind ?? null
  const previousDialogKind = useRef(dialogKind)
  useLayoutEffect(() => {
    const previous = previousDialogKind.current
    previousDialogKind.current = dialogKind
    if (previous === null || dialogKind === null || previous === dialogKind) return
    content.current?.focus({ preventScroll: true })
  }, [dialogKind])

  const showOperation = (): void => setDialog({ kind: 'operation' })
  const choose = (seen: boolean, postIds: string[]): void => {
    const selection = { author, filters: toPostFilters(filters), seen, postIds }
    setDialog({ kind: 'confirmation', selection, remainingCount: postIds.length, repair: false })
  }
  const retry = (): void => {
    const selection = bulk.operation?.selection
    if (!selection) return
    const sameFilters = JSON.stringify(selection.filters) === JSON.stringify(toPostFilters(filters))
    let remainingCount = null
    if (!disabled && posts && sameFilters) {
      const confirmed = new Set(selection.postIds)
      remainingCount = posts.rows.filter(
        (row) => confirmed.has(row.id) && wouldChangeSeen(row, selection.seen),
      ).length
    }
    setDialog({ kind: 'confirmation', selection, remainingCount, repair: true })
  }
  const confirm = (): void => {
    if (dialog?.kind !== 'confirmation') return
    if (bulk.start(dialog.selection)) showOperation()
  }

  return (
    <>
      {bulk.pending ? (
        <button
          ref={trigger}
          type="button"
          onClick={showOperation}
          className={BUTTON}
          aria-label="Show marking progress"
        >
          <LoaderCircle aria-hidden="true" className="size-3 motion-safe:animate-spin" />
          {progressLabel(bulk)}
        </button>
      ) : (
        showTrigger && (
          <BulkMarksMenu
            trigger={trigger}
            posts={posts}
            disabled={disabled || bulk.blocked}
            operation={bulk.operation}
            onChoose={choose}
            onShowOperation={showOperation}
            onCloseAutoFocus={(event) => {
              if (focusReturn.current.dialog || !focusReturn.current.active) event.preventDefault()
            }}
          />
        )
      )}
      {bulk.operation?.status === 'error' && !dialog && (
        <span role="alert" className="sr-only">
          {bulk.operation.error} Completed changes were kept.
        </span>
      )}
      <Dialog.Root
        open={active && dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
          <Dialog.Content
            ref={content}
            onKeyDownCapture={(event) => dismissLayerOnEscape(event, () => setDialog(null))}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              if (focusReturn.current.active && trigger.current?.isConnected)
                trigger.current.focus()
            }}
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border bg-card p-6 text-card-foreground shadow-xl outline-none"
          >
            {dialog?.kind === 'confirmation' ? (
              <ConfirmationView
                confirmation={dialog}
                blocked={bulk.blocked}
                onCancel={() => setDialog(null)}
                onConfirm={confirm}
              />
            ) : (
              <OperationView bulk={bulk} onClose={() => setDialog(null)} onRetry={retry} />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

type BulkMarksMenuProps = {
  trigger: RefObject<HTMLButtonElement | null>
  posts: PostList | undefined
  disabled: boolean
  operation: BulkController['operation']
  onChoose: (seen: boolean, postIds: string[]) => void
  onShowOperation: () => void
  onCloseAutoFocus: (event: Event) => void
}

function BulkMarksMenu({
  trigger,
  posts,
  disabled,
  operation,
  onChoose,
  onShowOperation,
  onCloseAutoFocus,
}: BulkMarksMenuProps) {
  const active = useTabActive()
  const [menuOpen, setMenuOpen] = useState(false)
  if (!active && menuOpen) setMenuOpen(false)
  const rows = posts?.rows ?? []
  const canMarkSeen = rows.some((row) => wouldChangeSeen(row, true))
  const canMarkUnseen = rows.some((row) => wouldChangeSeen(row, false))
  const unavailable = disabled || !posts

  const choose = (seen: boolean): void => {
    if (unavailable) return
    const ids = rows.filter((row) => wouldChangeSeen(row, seen)).map((row) => row.id)
    if (ids.length > 0) onChoose(seen, ids)
  }

  return (
    <DropdownMenu.Root open={active && menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenu.Trigger asChild>
        <button
          ref={trigger}
          type="button"
          className={BUTTON}
          aria-label="Mark posts"
          disabled={(unavailable || (!canMarkSeen && !canMarkUnseen)) && !operation}
        >
          <CheckCheck aria-hidden="true" className="size-3.5" />
          {operation?.status === 'error' ? 'Marking failed' : 'Mark all'}
          <ChevronDown aria-hidden="true" className="size-3" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          onKeyDownCapture={(event) => dismissLayerOnEscape(event, () => setMenuOpen(false))}
          onCloseAutoFocus={onCloseAutoFocus}
          className="z-40 min-w-48 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          <DropdownMenu.Item
            disabled={unavailable || !canMarkSeen}
            className={MENU_ITEM}
            onSelect={() => choose(true)}
          >
            Mark all as seen
          </DropdownMenu.Item>
          <DropdownMenu.Item
            disabled={unavailable || !canMarkUnseen}
            className={MENU_ITEM}
            onSelect={() => choose(false)}
          >
            Mark all as unseen
          </DropdownMenu.Item>
          {operation && (
            <DropdownMenu.Item className={MENU_ITEM} onSelect={onShowOperation}>
              Last marking result
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function confirmationTitle(confirmation: Confirmation): string {
  const action = confirmation.selection.seen ? 'seen' : 'unseen'
  if (confirmation.remainingCount === null) return `Retry marking posts as ${action}?`
  return `Mark ${plural(confirmation.remainingCount, 'post')} as ${action}?`
}

function ConfirmationView({
  confirmation,
  blocked,
  onCancel,
  onConfirm,
}: {
  confirmation: Confirmation
  blocked: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const { selection, repair, remainingCount } = confirmation
  return (
    <>
      <Dialog.Title className="text-lg leading-snug font-semibold">
        {confirmationTitle(confirmation)}
      </Dialog.Title>
      <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {repair
          ? 'Retry only the original posts. Completed changes are kept.'
          : 'Locked posts and posts added after this dialog opened keep their marks.'}
      </Dialog.Description>
      {remainingCount === null && (
        <p className="mt-3 text-sm text-muted-foreground">
          The remaining count is unavailable. You originally confirmed{' '}
          {plural(selection.postIds.length, 'post')}.
        </p>
      )}
      <FilterSummary filters={selection.filters} />
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" className={BUTTON} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          disabled={blocked}
          onClick={onConfirm}
          className={`${BUTTON} border-transparent bg-primary text-primary-foreground hover:bg-primary/90`}
        >
          Mark as {selection.seen ? 'seen' : 'unseen'}
        </button>
      </div>
    </>
  )
}

function operationTitle(bulk: BulkController): string {
  switch (bulk.operation?.status) {
    case 'success':
      return 'Posts marked'
    case 'error':
      return 'Marking failed'
    case undefined:
    case 'idle':
    case 'pending':
      return 'Marking posts'
  }
}

function OperationView({
  bulk,
  onClose,
  onRetry,
}: {
  bulk: BulkController
  onClose: () => void
  onRetry: () => void
}) {
  const operation = bulk.operation
  return (
    <>
      <Dialog.Title className="text-lg leading-snug font-semibold">
        {operationTitle(bulk)}
      </Dialog.Title>
      <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {operation?.status === 'error'
          ? 'Completed changes were kept. You can retry the same posts.'
          : 'Closing this window does not cancel changes already being saved.'}
      </Dialog.Description>
      {bulk.pending && <ProgressView bulk={bulk} />}
      {operation?.status === 'success' && (
        <p role="status" className="mt-4 text-sm">
          Marked {plural(operation.count ?? 0, 'post')} as{' '}
          {operation.selection.seen ? 'seen' : 'unseen'}.
        </p>
      )}
      {operation?.status === 'error' && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {operation.error}
        </p>
      )}
      {operation && <FilterSummary filters={operation.selection.filters} />}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" className={BUTTON} onClick={onClose}>
          Close
        </button>
        {operation?.status === 'error' && (
          <button type="button" className={BUTTON} disabled={bulk.blocked} onClick={onRetry}>
            Retry marking
          </button>
        )}
      </div>
    </>
  )
}

function progressLabel(bulk: BulkController): string {
  const progress = bulk.progress
  if (!progress?.active || progress.total === null) return 'Marking...'
  return `${formatCount(progress.completed)} / ${formatCount(progress.total)}`
}

function ProgressView({ bulk }: { bulk: BulkController }) {
  const progress = bulk.progress
  return (
    <div className="mt-4 text-sm" role="status">
      {progress?.active ? (
        <>
          <p className="tabular-nums">{progressText(progress)}</p>
          <progress
            aria-label="Marking progress"
            value={progress.total ? progress.completed : undefined}
            max={progress.total || undefined}
            className="mt-3 h-2 w-full accent-primary"
          />
          <p className="mt-2 text-muted-foreground">{plural(progress.changed, 'post')} changed</p>
        </>
      ) : (
        <p>Waiting for the marking result...</p>
      )}
      {bulk.progressError && (
        <p className="mt-2 text-muted-foreground">Progress is unavailable. Marking continues.</p>
      )}
    </div>
  )
}

function progressText(progress: BulkMarksProgressResponse): string {
  if (progress.total === null) return `${plural(progress.completed, 'post')} processed`
  return `${formatCount(progress.completed)} of ${formatCount(progress.total)} posts processed`
}

function FilterSummary({ filters }: { filters: PostFilters }) {
  const labels = filterSummary(filters)
  return (
    <ul aria-label="Selected filters" className="mt-4 flex flex-wrap gap-1.5">
      {labels.map((label) => (
        <li
          key={label}
          className="max-w-full rounded-md bg-secondary px-2 py-1 text-xs break-words text-secondary-foreground"
        >
          {label}
        </li>
      ))}
    </ul>
  )
}
