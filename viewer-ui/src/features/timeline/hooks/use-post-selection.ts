import { useContext, useMemo, useState } from 'react'

import { useSelectionMarks } from '@/features/timeline/hooks/use-bulk-marks'
import { isPostUnread } from '@/library/marks/post-marks'
import type { PostRow } from '@/library/model/api.gen'
import { useTabActive } from '@/ui-kit/tab-activity'
import { TooltipActive } from '@/ui-kit/tooltip-activity'

type SelectionScope = {
  author: string
  listKey: string
  currentId: string | undefined
  posts: readonly PostRow[]
  disabled: boolean
}

export type MenuAnchor = {
  trigger: HTMLElement
  postId?: string
  point?: { x: number; y: number }
}

type Selection = {
  scope: string
  manual: boolean
  ids: ReadonlySet<string>
  anchor?: string
  menu?: MenuAnchor | undefined
}

export type PostSelection = ReturnType<typeof usePostSelection>

/** Range endpoints belong to the full ordered result, including unmounted rows. */
function range(posts: readonly PostRow[], from: string | undefined, to: string) {
  const end = posts.findIndex(({ id }) => id === to)
  if (end === -1) return
  const start = posts.findIndex(({ id }) => id === from)
  const anchor = start === -1 ? end : start
  const rows = posts.slice(Math.min(anchor, end), Math.max(anchor, end) + 1)
  return {
    anchor: posts[anchor]?.id ?? to,
    ids: new Set(rows.filter((post) => post.access === 'open').map(({ id }) => id)),
  }
}

export function usePostSelection({ author, listKey, currentId, posts, disabled }: SelectionScope) {
  const active = useTabActive()
  const visible = useContext(TooltipActive)
  const scope = JSON.stringify([listKey, currentId])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [lockedAt, setLockedAt] = useState<number>()
  const marks = useSelectionMarks(author)
  if (selection && (!active || !visible || selection.scope !== scope)) setSelection(null)

  const ids = selection?.ids
  const selected = useMemo(
    () => (ids?.size ? posts.filter((post) => post.access === 'open' && ids.has(post.id)) : []),
    [ids, posts],
  )
  const manual = Boolean(selection?.manual)
  const selecting = manual || selected.length > 0
  const blocked = disabled || marks.blocked

  const cancel = (): void => setSelection(null)
  const start = (): void => setSelection({ scope, manual: true, ids: new Set() })
  const toggle = (id: string): void => {
    const next = new Set(ids)
    if (!next.delete(id)) next.add(id)
    setSelection({ scope, manual: true, ids: next, anchor: id })
  }
  const span = (id: string): void => {
    const next = range(posts, selection?.anchor ?? currentId, id)
    if (!next) return
    if (!next.ids.size) setLockedAt(Date.now())
    setSelection({ scope, manual, ...next })
  }
  const closeMenu = (): void => {
    setSelection((current) => current && { ...current, menu: undefined })
  }
  const context = (post: PostRow, anchor: MenuAnchor): void => {
    if (blocked) return
    if (post.access === 'locked') {
      closeMenu()
      setLockedAt(Date.now())
      return
    }
    const menu = { ...anchor, postId: post.id }
    if (selection?.ids.has(post.id)) setSelection({ ...selection, menu })
    else setSelection({ scope, manual, ids: new Set([post.id]), anchor: post.id, menu })
  }
  const showMenu = (trigger: HTMLElement): void => {
    setSelection((current) => current && { ...current, menu: { trigger } })
  }
  const mark = (seen: boolean): void => {
    const changes = selected.filter((post) => isPostUnread(post) === seen)
    closeMenu()
    if (blocked || !changes.length) return
    marks.mark(
      changes.map(({ id }) => id),
      seen,
      () => {
        // A newer selection or navigation may already own the toolbar.
        setSelection((current) => (current?.ids === ids ? null : current))
      },
    )
  }
  return {
    selecting,
    manual,
    ids,
    selected,
    disabled,
    blocked,
    lockedAt,
    menu: selection?.menu,
    start,
    cancel,
    toggle,
    span,
    context,
    showMenu,
    closeMenu,
    mark,
    marks,
  }
}
