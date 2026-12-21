import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'

import { KeyboardShortcuts } from '@/app/keyboard-shortcuts'

test('the help button and the physical shortcut share a dismissible dialog and return focus', async () => {
  render(<KeyboardShortcuts />)
  const trigger = screen.getByRole('button', { name: 'Keyboard shortcuts' })
  fireEvent.keyDown(document, { code: 'Slash', key: '/', shiftKey: false })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  fireEvent.keyDown(document, { code: 'Slash', key: ',', shiftKey: true })
  const help = screen.getByRole('dialog', { name: 'Keyboard shortcuts' })
  expect(help).toHaveTextContent('Shift + click')
  expect(help.querySelectorAll('dt')).toHaveLength(9)
  const close = within(help).getByRole('button', { name: 'Close keyboard shortcuts' })
  expect(close).toHaveFocus()
  fireEvent.keyDown(close, { key: '?', repeat: true })
  expect(help).toBeVisible()
  fireEvent.keyDown(close, { key: '?' })
  await waitFor(() => expect(trigger).toHaveFocus())
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Close keyboard shortcuts' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(trigger)
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close keyboard shortcuts' }), {
    key: 'Escape',
  })
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
  await waitFor(() => expect(trigger).toHaveFocus())
})

test('help leaves editors, other dialogs and modified chords alone', () => {
  const { rerender } = render(
    <>
      <KeyboardShortcuts />
      <input aria-label="Search" />
    </>,
  )
  fireEvent.keyDown(screen.getByRole('textbox'), { key: '?' })
  fireEvent.keyDown(document, { key: '?', ctrlKey: true })
  rerender(
    <>
      <KeyboardShortcuts />
      <div role="dialog" aria-label="Preview" />
    </>,
  )
  fireEvent.keyDown(document, { key: '?' })
  expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument()
})
