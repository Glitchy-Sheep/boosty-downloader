import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import {
  ApiError,
  getMarksProgress,
  markSelection,
  setSeenMany,
  undoSelection,
} from '@/library/data/api'
import { settleActiveReads, type WriteContext } from '@/library/data/mutation-reads'
import { authorQuery, authorsQuery } from '@/library/data/queries'
import { markMutationKeys } from '@/library/marks/mark-keys'
import type { BulkMarksResult, PostFilters, SelectionResult } from '@/library/model/api.gen'

export type BulkMarkSelection = {
  author: string
  filters: PostFilters
  seen: boolean
  postIds: string[]
}

type BulkMarkOperation = {
  id: number
  selection: BulkMarkSelection
  status: 'idle' | 'pending' | 'success' | 'error'
  count: number | null
  error: string | null
}

type MarkContext = WriteContext & { respondedAt?: number; completedAt?: number }

const PROGRESS_INTERVAL_MS = 250
const UNDO_MS = 10_000

function authorQueries(author: string) {
  return [
    ['post', author],
    ['posts', author],
    ['facets', author],
    ['media', author],
    authorQuery(author).queryKey,
    authorsQuery().queryKey,
  ]
}

/** All multi-post writes share the author's lock until affected reads are fresh. */
function useMarkWriter<Input extends { author: string }, Result>(
  author: string,
  mutationKey: readonly string[],
  mutationFn: (command: Input) => Promise<Result>,
) {
  const client = useQueryClient()
  const lock = { mutationKey: markMutationKeys.author(author) }
  const blocked = useIsMutating(lock) > 0
  const mutation = useMutation({
    mutationKey,
    mutationFn,
    onMutate: (): MarkContext => ({ phase: 'writing' }),
    onSettled: async (_data, _error, command, context) => {
      if (context) {
        context.phase = 'refreshing'
        context.respondedAt = Date.now()
      }
      const queries = authorQueries(command.author)
      await settleActiveReads(client, queries)
      await Promise.all(queries.map((queryKey) => client.invalidateQueries({ queryKey })))
      if (context) context.completedAt = Date.now()
    },
  })

  const start = (command: Input, onSuccess?: () => void): boolean => {
    if (command.author !== author || client.isMutating(lock)) return false
    mutation.mutate(command, onSuccess ? { onSuccess } : {})
    return true
  }
  return { start, blocked }
}

/** The mutation outlives its dialog; only its POST result establishes completion. */
export function useBulkMarks(author: string) {
  const mutationKey = markMutationKeys.bulk(author)
  const operations = useMutationState({
    filters: { mutationKey, exact: true },
    select: (mutation): BulkMarkOperation | null => {
      const selection = mutation.state.variables as BulkMarkSelection | undefined
      const result = mutation.state.data as BulkMarksResult | undefined
      if (!selection) return null
      return {
        id: mutation.mutationId,
        selection,
        status: mutation.state.status,
        count: result?.count ?? null,
        error: mutation.state.error?.message ?? null,
      }
    },
  })
  const operation = operations.at(-1) ?? null
  const pending = operation?.status === 'pending'
  const progress = useQuery({
    queryKey: ['bulk-mark-progress', author, operation?.id ?? null],
    queryFn: ({ signal }) => getMarksProgress(author, signal),
    enabled: pending,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: pending ? PROGRESS_INTERVAL_MS : false,
  })
  const writer = useMarkWriter(author, mutationKey, (selection: BulkMarkSelection) =>
    setSeenMany(selection.author, {
      filters: selection.filters,
      seen: selection.seen,
      post_ids: selection.postIds,
    }),
  )

  return {
    start: (selection: BulkMarkSelection) => writer.start(structuredClone(selection)),
    blocked: writer.blocked,
    pending,
    operation,
    progress: progress.data,
    progressError: progress.error,
  }
}

type UndoOffer = { token: string; firstId: string | undefined; expiresAt: number }

type SelectionCommand =
  | { author: string; postIds: string[]; seen: boolean; previous: UndoOffer | undefined }
  | { author: string; undo: UndoOffer }

async function writeSelection(command: SelectionCommand): Promise<SelectionResult> {
  if ('undo' in command)
    return { ...(await undoSelection(command.author, command.undo.token)), undo: null }
  return markSelection(command.author, command.postIds, command.seen)
}

function canRetryUndo(error: Error): boolean {
  if (!(error instanceof ApiError)) return true
  return error.status >= 500 || error.code === 'library_unavailable' || error.code === 'marks_busy'
}

function undoOffer(
  command: SelectionCommand,
  result: SelectionResult | undefined,
  error: Error | null,
  respondedAt: number,
): UndoOffer | undefined {
  if ('undo' in command) return error && canRetryUndo(error) ? command.undo : undefined
  if (result?.count === 0 && result.undo === null) return command.previous
  if (!result?.undo) return
  return { token: result.undo, firstId: command.postIds[0], expiresAt: respondedAt + UNDO_MS }
}

/** Undo belongs to one explicit selection, even after the mobile sheet remounts. */
export function useSelectionMarks(author: string) {
  const mutationKey = [...markMutationKeys.bulk(author), 'selection']
  const writer = useMarkWriter(author, mutationKey, writeSelection)
  const operations = useMutationState({
    filters: { mutationKey, exact: true },
    select: ({ state }) => {
      const command = state.variables as SelectionCommand | undefined
      if (!command) return undefined
      const context = state.context as MarkContext | undefined
      const result = state.data as SelectionResult | undefined
      return {
        pending: state.status === 'pending',
        seen: 'seen' in command ? command.seen : null,
        error: state.error?.message,
        time: context?.completedAt ?? state.submittedAt,
        offer: undoOffer(command, result, state.error, context?.respondedAt ?? state.submittedAt),
        result,
      }
    },
  })
  const operation = operations.at(-1)
  return {
    blocked: writer.blocked,
    operation,
    mark: (postIds: string[], seen: boolean, saved: () => void) =>
      writer.start({ author, postIds: [...postIds], seen, previous: operation?.offer }, saved),
    undo: (token: string, saved: () => void) => {
      const undo = operation?.offer
      if (!undo || undo.token !== token || Date.now() >= undo.expiresAt) return false
      return writer.start({ author, undo }, saved)
    },
  }
}
