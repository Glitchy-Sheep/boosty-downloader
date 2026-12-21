import { useSuspenseQuery } from '@tanstack/react-query'
import { Outlet, useLocation } from '@tanstack/react-router'

import { AppShell } from '@/app/app-shell'
import { AuthorsPage } from '@/features/authors'
import { PlayerBar, PlayerProvider } from '@/features/player'
import { authorsQuery } from '@/library/data/queries'
import { FileActionsProvider } from '@/library/opener/file-actions-provider'
import { FileNotice } from '@/library/opener/file-notice'

export function ViewerShell() {
  const pathname = useLocation({ select: (location) => location.pathname })
  return (
    <PlayerProvider>
      <FileActionsProvider>
        <AppShell isAuthorsPage={pathname === '/'} footer={<PlayerBar />}>
          <Outlet />
        </AppShell>
        <FileNotice />
      </FileActionsProvider>
    </PlayerProvider>
  )
}

export function LoadingAuthors() {
  return (
    <p role="status" className="mx-auto max-w-[1180px] p-8 text-muted-foreground">
      Loading authors...
    </p>
  )
}

export function NotFound() {
  return (
    <div className="mx-auto max-w-[1180px] p-8">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <a
        href="/"
        className="mt-4 inline-block rounded-sm text-primary underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Back to authors
      </a>
    </div>
  )
}

export function AuthorsScreen() {
  const { data } = useSuspenseQuery(authorsQuery())
  return <AuthorsPage authors={data} />
}
