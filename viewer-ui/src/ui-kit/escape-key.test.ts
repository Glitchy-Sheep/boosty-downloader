import { fireEvent, renderHook } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { useEscapeLayer } from '@/ui-kit/escape-key'

test('Escape stays available outside the lifetime of a layer', () => {
  const close = vi.fn()
  const panel = { current: document.createElement('div') }
  const layer = renderHook((open) => useEscapeLayer(open, panel, close), { initialProps: false })
  const press = () => fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(press()).toBe(true)
  layer.rerender(true)
  expect(press()).toBe(false)
  layer.rerender(false)
  expect(press()).toBe(true)
  layer.rerender(true)
  layer.unmount()
  expect(press()).toBe(true)
  expect(close).toHaveBeenCalledOnce()
})

test('a menu owns the whole press even when its parent renders during dismissal', () => {
  const viewer = { current: document.createElement('div') }
  const menu = { current: document.createElement('div') }
  const initialClose = vi.fn<() => void>()
  const closePhoto = vi.fn<() => void>()
  const closeMenu = vi.fn()
  const parent = renderHook((close) => useEscapeLayer(true, viewer, close), {
    initialProps: initialClose,
  })
  const child = renderHook(() => useEscapeLayer(true, menu, closeMenu))
  parent.rerender(closePhoto)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(closeMenu).toHaveBeenCalledOnce()
  child.unmount()
  fireEvent.keyUp(document.body, { key: 'Escape' })
  expect(closePhoto).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(initialClose).not.toHaveBeenCalled()
  expect(closePhoto).toHaveBeenCalledOnce()
})
