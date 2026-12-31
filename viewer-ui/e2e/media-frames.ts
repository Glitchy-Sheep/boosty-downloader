import type { Page } from '@playwright/test'

import { expect } from './media-fixtures'
import {
  captureSwitch,
  type SwitchCaptureWindow,
  type SwitchFrame,
  type SwitchRecording,
  type TabAction,
  type TabName,
} from './media-switch-recording'

export type {
  SwitchCaptureWindow,
  SwitchFrame,
  SwitchRecording,
  TabAction,
  TabName,
} from './media-switch-recording'

const motionBudgetMs = 400

/** Record rendered frames, including the delayed response and the first mounted pane. */
export async function switchFrames(
  page: Page,
  action: TabAction,
  capture: SwitchCaptureWindow = {},
): Promise<SwitchRecording> {
  return page.evaluate(captureSwitch, { action, ...capture, motionBudgetMs })
}

/** Sample actual CSS transitions separately from the wall-clock recordings. */
export async function verifyTabMotion(page: Page, destination: TabName): Promise<void> {
  const { pill, pane } = await page.evaluate(async (tab) => {
    const track = (selector: string) =>
      new Promise<number[]>((resolve, reject) => {
        const sample = (event: TransitionEvent): void => {
          const element = event.target
          if (
            event.propertyName !== 'transform' ||
            !(element instanceof HTMLElement) ||
            !element.matches(selector)
          )
            return
          document.removeEventListener('transitionrun', sample)
          const motion = element
            .getAnimations()
            .find(
              (animation) =>
                animation instanceof CSSTransition && animation.transitionProperty === 'transform',
            )
          if (!motion || motion.effect?.getTiming().duration !== 260) {
            reject(new Error(`Expected a 260 ms transform on ${selector}`))
            return
          }
          motion.pause()
          const positions = [0, 30, 60, 90, 130, 195, 260].map((time) => {
            motion.currentTime = time
            return new DOMMatrix(getComputedStyle(element).transform).m41
          })
          motion.finish()
          resolve(positions)
        }
        document.addEventListener('transitionrun', sample)
      })
    const positions = Promise.all([
      track('.author-tab-pill'),
      track(`.author-pane[data-tab="${tab}"]`),
    ])
    const name = tab === 'media' ? 'Media' : 'Posts'
    document.querySelector<HTMLAnchorElement>(`header a[aria-label="${name}"]`)!.click()
    const [pill, pane] = await positions
    return { pill, pane }
  }, destination)
  const direction = destination === 'media' ? 1 : -1
  expect(new Set(pill.map(Math.round)).size).toBeGreaterThanOrEqual(4)
  expect(pill.every((x, i) => i === 0 || direction * (x - pill[i - 1]!) >= 0)).toBe(true)
  expect(pane[0]).toBe(24 * direction)
  expect(pane.at(-1)).toBe(0)
  expect(pane.every((x, i) => i === 0 || Math.abs(x) <= Math.abs(pane[i - 1]!))).toBe(true)
  const moving = pane.filter((x) => Math.abs(x) > 0.5)
  expect(new Set(moving.map(Math.round)).size).toBeGreaterThanOrEqual(3)
  expect(moving.every((x) => direction * x > 0)).toBe(true)
}

export function verifySwitch(frames: SwitchFrame[], destination: TabName): void {
  const coverage = frames.map(
    (frame) =>
      1 -
      frame.panes
        .filter((pane) => pane.visible)
        .reduce((rest, pane) => rest * (1 - pane.opacity), 1),
  )
  expect(
    Math.min(...coverage),
    'Every rendered frame keeps at least 99% pane coverage',
  ).toBeGreaterThanOrEqual(0.99)
  expect(new Set(frames.map((frame) => Math.round(frame.logo * 10))).size).toBe(1)
  expect(frames.length).toBeGreaterThanOrEqual(4)
  const firstPill = frames[0]!.pill
  const lastPill = frames.at(-1)!.pill
  const direction = destination === 'media' ? 1 : -1
  expect((lastPill - firstPill) * direction).toBeGreaterThan(0)
  expect(
    frames.some(
      ({ pill }) => (pill - firstPill) * direction > 0 && (lastPill - pill) * direction > 0,
    ),
  ).toBe(true)
  const incoming = frames.flatMap((frame) => {
    const pane = frame.panes.find((value) => value.tab === destination)
    return pane ? [{ ...pane, time: frame.time }] : []
  })
  const visible = incoming.filter((pane) => pane.visible)
  expect(visible.length).toBeGreaterThanOrEqual(3)
  expect(visible.every((pane) => direction * pane.x >= 0)).toBe(true)
  expect(
    visible.some((pane) => direction * pane.x > 0 && pane.opacity > 0 && pane.opacity < 1),
  ).toBe(true)
  const appeared = visible[0]
  // Time the first visually opaque frame at 8-bit precision.
  const settled = visible.find(
    (pane) => Math.round(pane.opacity * 255) === 255 && Math.abs(pane.x) < 0.1,
  )
  expect(settled).toBeDefined()
  expect(settled!.time - appeared!.time).toBeLessThan(motionBudgetMs)
  const last = frames.at(-1)!
  expect(last.panes.find((pane) => pane.tab === destination)).toMatchObject({
    opacity: 1,
    x: 0,
    visible: true,
    inert: false,
  })
  expect(
    last.panes
      .filter((pane) => pane.tab !== destination)
      .every((pane) => !pane.visible && pane.inert),
  ).toBe(true)
}

export async function firstTile(page: Page): Promise<string> {
  await page.waitForFunction(
    () => {
      const scroller = document.querySelector('[data-media-scroller]')
      if (!scroller) return false
      const viewport = scroller.getBoundingClientRect()
      return [...scroller.querySelectorAll('button[data-media-id]')].some((tile) => {
        const bounds = tile.getBoundingClientRect()
        return bounds.bottom > viewport.top + 1 && bounds.top < viewport.bottom
      })
    },
    undefined,
    { timeout: 5_000 },
  )
  return page.locator('[data-media-scroller]').evaluate((scroller) => {
    const top = scroller.getBoundingClientRect().top
    const first = [...scroller.querySelectorAll<HTMLButtonElement>('button[data-media-id]')]
      .filter((tile) => tile.getBoundingClientRect().bottom > top + 1)
      .sort(
        (left, right) =>
          left.getBoundingClientRect().top - right.getBoundingClientRect().top ||
          left.getBoundingClientRect().left - right.getBoundingClientRect().left,
      )[0]
    if (!first?.dataset.mediaId) throw new Error('No visible media tile')
    return first.dataset.mediaId
  })
}

export async function anchored(page: Page, id: string): Promise<boolean> {
  return page.locator('[data-media-scroller]').evaluate((scroller, id) => {
    const top = scroller.getBoundingClientRect().top
    const tile = [...scroller.querySelectorAll<HTMLElement>('[data-media-id]')].find(
      (item) => item.dataset.mediaId === id,
    )
    const bounds = tile?.getBoundingClientRect()
    return Boolean(bounds && bounds.bottom > top + 1 && bounds.top <= top + 1)
  }, id)
}

export type AnchorFrame = {
  time: number
  width: number
  gridWidth: number
  anchored: boolean
  scroll: number
  scrollerTop: number
  tileTop: number | null
  tileBottom: number | null
  rowTransform: string | null
  columns: string | null
}
declare global {
  interface Window {
    mediaAnchorCapture?: { running: boolean; frames: AnchorFrame[] }
  }
}

export async function beginAnchorFrames(page: Page, id: string): Promise<void> {
  await page.evaluate((id) => {
    const capture = { running: true, frames: [] as AnchorFrame[] }
    const began = performance.now()
    window.mediaAnchorCapture = capture
    const tick = (): void => {
      if (!capture.running) return
      const scroller = document.querySelector<HTMLElement>('[data-media-scroller]')!
      const top = scroller.getBoundingClientRect().top
      const tile = [...scroller.querySelectorAll<HTMLElement>('[data-media-id]')].find(
        (element) => element.dataset.mediaId === id,
      )
      const bounds = tile?.getBoundingClientRect()
      const row = tile?.closest('[data-media-grid] > *')
      capture.frames.push({
        time: performance.now() - began,
        width: innerWidth,
        gridWidth: document.querySelector('[data-media-grid]')!.getBoundingClientRect().width,
        scroll: scroller.scrollTop,
        scrollerTop: top,
        tileTop: bounds?.top ?? null,
        tileBottom: bounds?.bottom ?? null,
        rowTransform: row ? getComputedStyle(row).transform : null,
        columns: row ? getComputedStyle(row).gridTemplateColumns : null,
        anchored: Boolean(bounds && bounds.top <= top + 1 && bounds.bottom > top + 1),
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, id)
}

export async function endAnchorFrames(page: Page): Promise<AnchorFrame[]> {
  return page.evaluate(() => {
    const capture = window.mediaAnchorCapture
    if (!capture) throw new Error('Anchor recording was not started')
    capture.running = false
    delete window.mediaAnchorCapture
    return capture.frames
  })
}
