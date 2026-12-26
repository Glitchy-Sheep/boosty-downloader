import { Link } from '@tanstack/react-router'
import { useMemo, useState, type ReactNode } from 'react'

import { HeaderSlots } from '@/app/header-slots'
import logo from '@/ui-kit/boosty.svg'
import { cn } from '@/ui-kit/cn'

export function AppShell({
  children,
  isAuthorsPage = true,
  footer,
}: {
  children?: ReactNode
  isAuthorsPage?: boolean
  footer?: ReactNode
}) {
  const [start, setStart] = useState<HTMLElement | null>(null)
  const [tabs, setTabs] = useState<HTMLElement | null>(null)
  const slots = useMemo(() => ({ start, tabs }), [start, tabs])
  return (
    <div className="flex h-dvh flex-col">
      <header
        className={cn(
          'flex h-12 shrink-0 items-center gap-2 border-b bg-card px-3 text-[13px] max-[390px]:gap-1 max-[390px]:px-2 md:h-14 md:gap-4 md:px-4',
          isAuthorsPage && 'max-md:hidden',
        )}
      >
        <div
          ref={setStart}
          data-header-slot="start"
          className={cn(
            'flex shrink-0 items-center',
            isAuthorsPage ? 'empty:hidden' : 'w-7 max-md:has-[button:disabled]:hidden',
          )}
        />
        <Link
          to="/"
          aria-label="Boosty Library"
          className="hidden shrink-0 items-center gap-2.5 rounded-md text-sm font-semibold tracking-[-0.3px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:flex"
        >
          <img alt="" src={logo} width={28} height={28} />
          Boosty Library
        </Link>
        <nav
          aria-label="Library"
          className="hidden h-5 shrink-0 items-center border-l pl-4 md:flex"
        >
          <Link
            to="/"
            aria-current={isAuthorsPage ? 'page' : undefined}
            className={cn(
              'rounded-sm outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50',
              !isAuthorsPage && 'text-muted-foreground',
            )}
          >
            Authors
          </Link>
        </nav>
        <div ref={setTabs} className="contents" />
      </header>
      <main aria-label={isAuthorsPage ? 'Authors' : 'Library'} className="min-h-0 flex-1">
        <HeaderSlots value={slots}>{children}</HeaderSlots>
      </main>
      {footer}
    </div>
  )
}
