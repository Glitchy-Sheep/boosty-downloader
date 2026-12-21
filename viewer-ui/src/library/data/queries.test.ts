import { MutationObserver, QueryObserver } from '@tanstack/react-query'
import { afterEach, expect, test, vi } from 'vitest'

import { markSelection } from '@/library/data/api'
import { authorsQuery, createQueryClient } from '@/library/data/queries'

afterEach(() => vi.unstubAllGlobals())

test('a reconnect refreshes failed active reads without replaying a rejected selection', async () => {
  const reads = vi
    .fn<() => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError('Connection refused.'))
    .mockResolvedValueOnce(Response.json([]))
  const writes = vi
    .fn<() => Promise<Response>>()
    .mockRejectedValue(new TypeError('Connection refused.'))
  vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
    init?.method === 'POST' ? writes() : reads(),
  )
  const client = createQueryClient()
  client.mount()
  window.dispatchEvent(new Event('offline'))
  const authors = new QueryObserver(client, authorsQuery())
  const unsubscribe = authors.subscribe(() => {})
  const selection = new MutationObserver(client, {
    mutationFn: () => markSelection('studio', ['post'], true),
  })
  try {
    await vi.waitFor(() => expect(authors.getCurrentResult().isError).toBe(true))
    await expect(selection.mutate(undefined)).rejects.toThrow('Connection refused.')

    window.dispatchEvent(new Event('online'))

    await vi.waitFor(() => expect(authors.getCurrentResult().data).toEqual([]))
    expect(reads).toHaveBeenCalledTimes(2)
    expect(writes).toHaveBeenCalledOnce()
    expect(selection.getCurrentResult().isError).toBe(true)
  } finally {
    window.dispatchEvent(new Event('online'))
    unsubscribe()
    client.unmount()
    client.clear()
  }
})
