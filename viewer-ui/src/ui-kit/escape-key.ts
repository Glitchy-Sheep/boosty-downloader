import { useEffectEvent, useLayoutEffect, type RefObject } from 'react'

import { keyboardLayer } from '@/ui-kit/keyboard-layer'

type EscapeLayer = {
  content: RefObject<HTMLElement | null>
  close: () => void
}

const layers: EscapeLayer[] = []

function dismissTopLayer(event: KeyboardEvent) {
  const layer = layers.at(-1)
  if (!layer?.content.current) return
  const owner = keyboardLayer(event.target) ?? keyboardLayer(document.activeElement)
  if (owner && owner !== layer.content.current) return
  event.preventDefault()
  event.stopPropagation()
  layer.close()
}

/** Hover previews may capture both key events by the time a photo opens. */
export function installEscapeCapture() {
  let pressed = false
  const handle = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' && event.code !== 'Escape') return
    // A menu can return focus to the viewer between keydown and keyup.
    const pairedRelease = event.type === 'keyup' && pressed
    pressed = event.type === 'keydown'
    if (pairedRelease || event.repeat || event.isComposing) return
    dismissTopLayer(event)
  }
  window.addEventListener('keydown', handle, true)
  window.addEventListener('keyup', handle, true)
  return () => {
    window.removeEventListener('keydown', handle, true)
    window.removeEventListener('keyup', handle, true)
  }
}

/** Only the last opened layer handles Escape. */
export function useEscapeLayer(
  open: boolean,
  content: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const close = useEffectEvent(onClose)
  useLayoutEffect(() => {
    if (!open) return
    const layer = { content, close: () => close() }
    layers.push(layer)
    return () => {
      layers.splice(layers.indexOf(layer), 1)
    }
  }, [open, content])
}
