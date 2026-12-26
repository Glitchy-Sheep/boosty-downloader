import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { PostPane } from '@/features/posts/post-pane'

test('keeps the original reading offset and player through a temporary empty result', () => {
  const playing = vi.fn()
  const display = (empty: boolean) => (
    <PostPane author="studio" postId="one" onPlayback={playing} empty={empty && <h2>Nothing</h2>}>
      <audio aria-label="Narration">
        <track kind="captions" src="narration.vtt" />
      </audio>
    </PostPane>
  )
  const view = render(display(false))
  const pane = screen.getByRole('region')
  const audio = screen.getByLabelText('Narration')
  Object.defineProperty(audio, 'paused', { value: false, configurable: true })
  fireEvent.play(audio)
  expect(playing).toHaveBeenLastCalledWith('one')
  Object.defineProperty(audio, 'paused', { value: true, configurable: true })
  fireEvent.pause(audio)
  expect(playing).toHaveBeenLastCalledWith(undefined)
  pane.scrollTop = 245
  fireEvent.scroll(pane)
  view.rerender(display(true))
  expect(pane.scrollTop).toBe(0)
  expect(audio).not.toBeVisible()
  fireEvent.scroll(pane)
  view.rerender(display(false))
  expect(screen.getByLabelText('Narration')).toBe(audio)
  expect(audio).toBeVisible()
  expect(pane.scrollTop).toBe(245)
})

test('retains reader scrolling across content updates and resets only for another post or author', () => {
  const view = render(
    <PostPane author="studio" postId="one">
      Saved text
    </PostPane>,
  )
  const pane = screen.getByRole('region', { name: 'Selected post' })
  pane.scrollTop = 120
  view.rerender(
    <PostPane author="studio" postId="one">
      Updated content
    </PostPane>,
  )
  expect(pane.scrollTop).toBe(120)
  view.rerender(
    <PostPane author="studio" postId="two">
      Another post
    </PostPane>,
  )
  expect(screen.getByRole('region', { name: 'Selected post' })).toBe(pane)
  expect(pane.scrollTop).toBe(0)
  pane.scrollTop = 470
  view.rerender(
    <PostPane author="other" postId="two">
      Another author
    </PostPane>,
  )
  expect(screen.getByRole('region', { name: 'Selected post' })).toBe(pane)
  expect(pane.scrollTop).toBe(0)
})
