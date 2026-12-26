const PASSIVE_IMAGE = 'pointer-fine:pointer-events-none'

/** Plain mouse clicks belong to the viewer. Keep native menus and touch gestures on the image. */
export function bindPhotoSurface(surface: HTMLElement | null) {
  const image = surface?.querySelector('img')
  if (!surface || !image) return
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const reset = () => image.classList.add(PASSIVE_IMAGE)
  reset()
  surface.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button === 2 || event.ctrlKey || event.pointerType !== 'mouse') {
        image.classList.remove(PASSIVE_IMAGE)
      }
    },
    options,
  )
  // Ctrl+click can fire a click or a context menu depending on the platform.
  for (const name of ['click', 'contextmenu', 'pointercancel', 'pointerleave']) {
    surface.addEventListener(name, reset, options)
  }
  return () => {
    controller.abort()
    image.classList.remove(PASSIVE_IMAGE)
  }
}
