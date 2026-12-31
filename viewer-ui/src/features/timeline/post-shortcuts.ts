import { acceptsLibraryShortcut } from '@/ui-kit/keyboard-shortcut'

type PostShortcut = 'next' | 'previous' | 'search' | 'sidebar' | 'seen' | 'favorite'

/** Physical positions keep the reading keys available on other keyboard layouts. */
export function postShortcut(code: string): PostShortcut | null {
  switch (code) {
    case 'KeyJ':
      return 'next'
    case 'KeyK':
      return 'previous'
    case 'Slash':
      return 'search'
    case 'BracketLeft':
      return 'sidebar'
    case 'KeyS':
      return 'seen'
    case 'KeyF':
      return 'favorite'
    default:
      return null
  }
}

/** Editors, native playback controls, menus and dialogs retain their own keyboard actions. */
export function acceptsPostShortcut(
  event: KeyboardEvent,
  document: Document,
  owner?: Element,
): boolean {
  return !event.shiftKey && acceptsLibraryShortcut(event, document, owner)
}
