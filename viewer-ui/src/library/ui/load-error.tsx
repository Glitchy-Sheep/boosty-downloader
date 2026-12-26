import { useQueryErrorResetBoundary } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'

import { ApiError } from '@/library/data/api'

export function LoadError({ error }: { error: unknown }) {
  const router = useRouter()
  const { reset } = useQueryErrorResetBoundary()
  useEffect(reset, [reset])
  const message = error instanceof ApiError ? error.message : 'Could not load the library.'
  return (
    <div className="mx-auto max-w-[1180px] p-8">
      <p role="alert">{message}</p>
      <button
        type="button"
        onClick={() => void router.invalidate()}
        className="mt-4 rounded-md border px-4 py-2 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Try again
      </button>
    </div>
  )
}
