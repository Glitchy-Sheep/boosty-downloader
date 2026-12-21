function ownsKeyboard(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('input, textarea, select, audio, video, [role="textbox"], [role="combobox"]'))
    return true
  const editable = target.closest('[contenteditable]')
  return editable !== null && editable.getAttribute('contenteditable')?.toLowerCase() !== 'false'
}

function isOpenOverlay(overlay: Element): boolean {
  if (overlay.matches('dialog:not([open])')) return false
  for (let element: Element | null = overlay; element; element = element.parentElement) {
    if (element.matches('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]'))
      return false
    const style = window.getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden') return false
  }
  return true
}

export function acceptsLibraryShortcut(
  event: KeyboardEvent,
  document: Document,
  owner?: Element | null,
): boolean {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    ownsKeyboard(event.target)
  )
    return false
  const target = event.target
  const picker =
    (event.code === 'Slash' || event.key === '?') && target instanceof Element
      ? target.closest('[data-library-picker]')
      : null
  return !Array.from(
    document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [role="menu"]'),
  ).some((overlay) => overlay !== owner && overlay !== picker && isOpenOverlay(overlay))
}
