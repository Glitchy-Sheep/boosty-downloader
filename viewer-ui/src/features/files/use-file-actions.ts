import { useCallback, useLayoutEffect, useRef, type RefCallback } from 'react'

import { copyText } from '@/features/files/clipboard'
import type { FileAction } from '@/features/files/model/file-action-types'
import { canViewInBrowser, localFilePath } from '@/features/files/model/local-file-path'
import { openMedia, openPostFolder } from '@/library/data/api'
import type { MediaItem, PostDetail } from '@/library/model/api.gen'
import { fileExecutionHint, fileNameOnDisk } from '@/library/model/file-presentation'
import { mediaPath } from '@/library/model/media-paths'
import { fileActionKey, type FileActionIdentity } from '@/library/opener/file-action-controller'
import { useFileActions, useFileActionState } from '@/library/opener/file-actions-provider'
import { useTabActive } from '@/ui-kit/tab-activity'

type CommandAction = Extract<FileAction, { kind: 'command' }>

function folderLabel(system: string | null): string {
  if (system === 'macos') return 'Open the post folder in Finder'
  if (system === 'windows') return 'Open the post folder in Explorer'
  return 'Open the post folder'
}

function revealLabel(system: string | null): string {
  if (system === 'macos') return 'Show in Finder'
  if (system === 'windows') return 'Show in Explorer'
  return 'Show in folder'
}

function useCopyPath(author: string, id: string, path: string | null) {
  const { controller } = useFileActions()
  const active = useTabActive()
  const cancel = useRef<() => void>(undefined)
  useLayoutEffect(
    () => () => {
      cancel.current?.()
      cancel.current = undefined
    },
    [active, controller, author, id, path],
  )
  return async () => {
    if (!active || path === null) return
    const request = controller.beginCopy(path)
    cancel.current = request.cancel
    request.complete(await copyText(path, request.isCurrent))
  }
}

export function useMediaFileActions(
  author: string,
  item: MediaItem,
  options?: { onOpen?: () => void },
): { actions: readonly FileAction[]; local: boolean } {
  const { controller, capabilities } = useFileActions()
  const { pending } = useFileActionState()
  const actions: FileAction[] = []
  const local = Boolean(capabilities?.open || capabilities?.reveal)
  const command = (
    action: FileActionIdentity['action'],
    label: string,
    operation: () => Promise<void>,
    hint: string | null = null,
  ): CommandAction => {
    const identity: FileActionIdentity = { author, kind: 'media', id: item.id, action }
    return {
      kind: 'command',
      id: action,
      label,
      hint,
      pending: pending.has(fileActionKey(identity)),
      run: () =>
        controller.run(identity, operation, action === 'open' ? options?.onOpen : undefined),
    }
  }
  if (capabilities?.open) {
    actions.push(
      command(
        'open',
        'Open in default app',
        () => openMedia(author, item.id, false),
        fileExecutionHint(item.file_type),
      ),
    )
  }
  if (capabilities?.reveal) {
    actions.push(
      command('reveal', revealLabel(capabilities.system), () => openMedia(author, item.id, true)),
    )
  }
  const path = local && capabilities ? localFilePath(capabilities, author, item.path) : null
  const copy = useCopyPath(author, item.id, path)
  if (path !== null) actions.push(command('copy', 'Copy path', copy))
  const href = mediaPath(author, item.path)
  if (capabilities && !local && canViewInBrowser(item.path)) {
    actions.push({ kind: 'link', id: 'view', label: 'View in a new tab', href, target: '_blank' })
  }
  actions.push({
    kind: 'link',
    id: 'download',
    label: 'Download a copy',
    href,
    download: fileNameOnDisk(item),
  })
  return { actions, local }
}

export function usePostFolderAction(
  author: string,
  post: Pick<PostDetail, 'id' | 'has_folder'>,
): CommandAction | null {
  const { controller, capabilities } = useFileActions()
  const { pending } = useFileActionState()
  if (!post.has_folder || !capabilities?.open || !capabilities.folders) return null
  const identity: FileActionIdentity = { author, kind: 'post', id: post.id, action: 'open' }
  return {
    kind: 'command',
    id: 'open',
    label: folderLabel(capabilities.system),
    hint: null,
    pending: pending.has(fileActionKey(identity)),
    run: () => controller.run(identity, () => openPostFolder(author, post.id)),
  }
}

/** The visible fullscreen dialog owns the single notice's accessible location. */
export function useFileNoticeHost(): RefCallback<HTMLElement> {
  const { controller } = useFileActions()
  const ownedHost = useRef<HTMLElement | null>(null)
  return useCallback(
    (host) => {
      if (!host) {
        if (ownedHost.current) controller.clearNoticeHost(ownedHost.current)
        ownedHost.current = null
        return
      }
      ownedHost.current = host
      controller.setNoticeHost(host)
      return () => {
        controller.clearNoticeHost(host)
        if (ownedHost.current === host) ownedHost.current = null
      }
    },
    [controller],
  )
}
