import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Check, ChevronRight, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'

import { AuthorAvatar, authorTitle, compareAuthors } from '@/features/authors'
import { authorsQuery, authorQuery } from '@/library/data/queries'
import type { AuthorTab } from '@/library/model/author-tab'
import { NO_FILTERS } from '@/library/model/filters'
import { NO_MEDIA_FILTERS } from '@/library/model/media-filters'
import { plural } from '@/library/ui/format'
import { dismissLayerOnEscape } from '@/ui-kit/keyboard-layer'

export function AuthorPicker({ author, tab }: { author: string; tab: AuthorTab }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const current = useQuery({ ...authorQuery(author), enabled: false }).data
  const authors = useQuery({ ...authorsQuery(), enabled: open })
  const title = current ? authorTitle(current) : author
  const dialog = useRef<HTMLDivElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // A user who moved to another control while the list loaded keeps focus.
    if (open && !authors.isPending && document.activeElement === dialog.current) {
      selected.current?.focus()
    }
  }, [open, authors.isPending])

  useEffect(() => {
    document.title = `${title} · Boosty Library`
    return () => {
      document.title = 'Boosty Library'
    }
  }, [title])
  function choose(name: string) {
    setOpen(false)
    if (name === author) return
    const params = { author: name }
    if (tab === 'media') void navigate({ to: '/a/$author/media', params, search: NO_MEDIA_FILTERS })
    else void navigate({ to: '/a/$author', params, search: NO_FILTERS })
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <ChevronRight
        size={14}
        aria-hidden="true"
        className="-mx-2 hidden shrink-0 text-muted-foreground md:block"
      />
      <Dialog.Trigger
        aria-label={`${title} · Authors`}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-[14px] font-semibold outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring max-[390px]:gap-[5px] max-[390px]:text-[13px] md:min-h-7 md:flex-initial md:text-[13px] md:font-medium"
      >
        {current && <AuthorAvatar author={current} className="size-6 md:size-5" />}
        <span className="truncate">{title}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-[#070a1199]" />
        <Dialog.Content
          ref={dialog}
          onKeyDownCapture={(event) => dismissLayerOnEscape(event, () => setOpen(false))}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            const target = selected.current ?? (authors.isPending ? dialog.current : null)
            if (!target) return
            event.preventDefault()
            target.focus()
          }}
          className="fixed top-1/2 left-1/2 z-[90] max-h-[calc(100dvh-24px)] w-[min(348px,100%-24px)] -translate-1/2 overflow-y-auto overscroll-contain rounded-[15px] border bg-card p-2 text-sm shadow-xl outline-none"
        >
          <div className="flex items-center justify-between pb-1 pl-2.5">
            <Dialog.Title className="text-lg font-semibold">Authors</Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="grid size-11 place-items-center rounded-lg outline-none hover:bg-popover focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X size={18} aria-hidden="true" />
            </Dialog.Close>
          </div>
          {authors.isPending && (
            <p className="p-3 text-muted-foreground" role="status">
              Loading authors...
            </p>
          )}
          {authors.isError && (
            <p className="p-3" role="alert">
              Could not load authors.{' '}
              <button
                type="button"
                className="text-primary underline"
                onClick={() => void authors.refetch()}
              >
                Retry
              </button>
            </p>
          )}
          {authors.data?.toSorted(compareAuthors).map((entry) => (
            <button
              type="button"
              key={entry.name}
              ref={entry.name === author ? selected : undefined}
              onClick={() => choose(entry.name)}
              aria-pressed={entry.name === author}
              aria-label={`${authorTitle(entry)} ${plural(entry.posts, 'post')}`}
              className="flex min-h-11 w-full items-center gap-3 rounded-[9px] p-2.5 text-left outline-none hover:bg-popover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary-soft"
            >
              <AuthorAvatar author={entry} className="size-9" />
              <span className="min-w-0">
                <strong className="block truncate font-semibold">{authorTitle(entry)}</strong>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {plural(entry.posts, 'post')}
                </span>
              </span>
              {entry.name === author && (
                <Check size={18} aria-hidden="true" className="ml-auto shrink-0 text-primary" />
              )}
            </button>
          ))}
          <Link
            to="/"
            className="mt-1 flex min-h-11 items-center gap-1 border-t px-2.5 text-primary hover:underline"
          >
            All authors <ChevronRight aria-hidden="true" size={14} />
          </Link>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
