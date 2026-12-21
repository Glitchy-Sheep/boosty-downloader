import { CircleAlert, CircleCheck, LoaderCircle, Lock } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

import type { PostSelection } from '@/features/timeline/hooks/use-post-selection'
import { plural } from '@/library/ui/format'

type SelectionNoticeProps = {
  selection: PostSelection
  sidebar: RefObject<HTMLElement | null>
}

const ERROR_MS = 10_000
const NOTICE_MS = 3_000

/** A locked-row hint never hides a still-available Undo. */
function useNoticeWindow({ lockedAt, marks: { operation } }: PostSelection) {
  const [tick, setTick] = useState(() => Date.now())
  const now = Math.max(tick, lockedAt ?? 0, operation?.time ?? 0)
  const button = useRef<HTMLButtonElement>(null)
  const offer = operation?.offer && now < operation.offer.expiresAt ? operation.offer : undefined
  const locked = Boolean(lockedAt && lockedAt > (operation?.time ?? 0) && !offer)
  const time = locked ? lockedAt : operation?.time
  const pending = operation?.pending
  const duration = !locked && operation?.error ? ERROR_MS : NOTICE_MS
  const noticeEnd = time && time + duration
  const nextChange = offer?.expiresAt ?? noticeEnd
  useLayoutEffect(() => {
    if (!nextChange || pending || now >= nextChange) return
    const timer = window.setTimeout(() => setTick(Date.now()), nextChange - Date.now())
    // Saving can finish after the reader has moved focus to another control.
    if (document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true })
    }
    return () => window.clearTimeout(timer)
  }, [nextChange, pending, now])

  return { button, locked, offer, visible: Boolean(pending || (nextChange && nextChange > now)) }
}

function focusRestoredPost(
  panel: HTMLElement | null,
  id: string | undefined,
  trigger: HTMLElement,
) {
  if (document.activeElement !== document.body && document.activeElement !== trigger) return
  const row = Array.from(panel?.querySelectorAll<HTMLAnchorElement>('[data-post-id]') ?? []).find(
    (element) => element.dataset.postId === id,
  )
  const target = row ?? panel?.querySelector<HTMLElement>('[data-post-list]')
  target?.focus({ preventScroll: true })
}

function selectionMessage(operation: PostSelection['marks']['operation'], canUndo: boolean) {
  if (operation?.error) return operation.error
  if (!operation?.result) return
  const { seen, result } = operation
  const count = plural(result.count, 'post')
  if (seen === null) return `Restored marks for ${count}`
  if (canUndo && result.count === 0) return 'No changes. Undo applies to the previous selection.'
  return `${count} marked as ${seen ? 'seen' : 'unseen'}`
}

export function SelectionNotice({ selection, sidebar }: SelectionNoticeProps) {
  const { operation, undo, blocked } = selection.marks
  const { button, locked, offer, visible } = useNoticeWindow(selection)
  if (!visible) return null
  if (operation?.pending) {
    return (
      <div role="status" className="post-selection-notice">
        <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
        {operation.seen === null ? 'Restoring marks...' : 'Marking posts...'}
      </div>
    )
  }
  if (locked) {
    return (
      <div role="status" className="post-selection-notice">
        <Lock aria-hidden="true" />
        Locked posts cannot be marked.
      </div>
    )
  }
  const message = selectionMessage(operation, Boolean(offer))
  if (!message) return null
  return (
    <div role={operation?.error ? 'alert' : 'status'} className="post-selection-notice">
      {operation?.error ? <CircleAlert aria-hidden="true" /> : <CircleCheck aria-hidden="true" />}
      <span className="flex-1">{message}</span>
      {offer && (
        <button
          ref={button}
          type="button"
          disabled={blocked}
          onClick={({ currentTarget }) =>
            undo(offer.token, () =>
              focusRestoredPost(sidebar.current, offer.firstId, currentTarget),
            )
          }
        >
          Undo
        </button>
      )}
    </div>
  )
}
