import { setTimeout as delay } from 'node:timers/promises'

import type { Locator } from '@playwright/test'

import {
  expect,
  test,
  API_PATH,
  AUTHOR,
  GALLERY,
  detail,
  inventory,
  mediaPath,
  openMedia,
  pane,
  postId,
  readyPlayer,
  resetMarks,
  scroller,
  tab,
} from './media-fixtures'

async function expectCenteredSteps(dialog: Locator) {
  const offsets = await dialog.evaluate((root) => {
    const media = root.querySelector('img, video')!.getBoundingClientRect()
    const note = root.querySelector('.resume-note')?.getBoundingClientRect()
    if (
      note &&
      (note.top < media.bottom || note.top - media.bottom > 12 || note.bottom > innerHeight)
    )
      throw new Error('Resume actions should fit immediately below the video')
    const steps = root.querySelectorAll(
      'button[aria-label="Previous media"], button[aria-label="Next media"]',
    )
    return [...steps].map((button) => {
      const step = button.getBoundingClientRect()
      return Math.abs((step.top + step.bottom - media.top - media.bottom) / 2)
    })
  })
  expect(offsets.length).toBeGreaterThan(0)
  expect(Math.max(...offsets)).toBeLessThanOrEqual(0.5)
}

test('fullscreen pushes once, steps replace, Escape focuses the last tile and Back does not reopen it', async ({
  page,
  corpus,
}) => {
  await page.goto(corpus.origin)
  await page.getByRole('link', { name: /Media Checks/ }).click()
  await tab(page, 'Media')
  const data = await inventory(page, corpus)
  const visuals = data.items.filter((item) => item.kind === 'images' || item.kind === 'videos')
  await page.locator(`[data-media-id="${visuals[0]!.id}"]`).click()
  const dialog = page.getByRole('dialog', { name: 'Media viewer' })
  await expect(dialog).toBeFocused()
  await expect(dialog).toContainText(`1 / ${visuals.length}`)
  const length = await page.evaluate(() => history.length)
  await page.keyboard.press('ArrowRight')
  await expect(dialog).toContainText(`2 / ${visuals.length}`)
  await expectCenteredSteps(dialog)
  await expect(page).toHaveURL(
    new RegExp(`open=${encodeURIComponent(visuals[1]!.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
  )
  expect(await page.evaluate(() => history.length)).toBe(length)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator(`[data-media-id="${visuals[1]!.id}"]`)).toBeFocused()
  expect(new URL(page.url()).searchParams.has('open')).toBe(false)
  await page.goBack()
  await expect(pane(page, 'posts')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await page.goForward()
  await expect(pane(page, 'media')).toBeVisible()
  await page.goForward()
  await expect(dialog).toContainText(`2 / ${visuals.length}`)
})

test('a focused gallery control yields to a photo click without losing keyboard navigation', async ({
  page,
  corpus,
}) => {
  const data = await openMedia(page, corpus, 'view=images')
  const first = data.items[0]!
  await page.locator(`[data-media-id="${first.id}"]`).click()
  const dialog = page.getByRole('dialog', { name: 'Media viewer' })
  const surface = dialog.locator('picture')
  await dialog.getByRole('button', { name: 'Close media viewer' }).focus()
  await surface.click()
  await expect(dialog).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(dialog).toContainText(`2 / ${data.items.length}`)
  await surface.click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator(`[data-media-id="${data.items[1]!.id}"]`)).toBeFocused()
})

test('a direct deep link closes by replacement and a distant selected tile regains focus', async ({
  page,
  corpus,
}) => {
  const data = await inventory(page, corpus, 'view=images', GALLERY)
  const distant = data.items[1400]!
  await page.goto(corpus.origin)
  await page.goto(
    `${corpus.origin}${mediaPath(GALLERY, `view=images&open=${encodeURIComponent(distant.id)}`)}`,
  )
  const dialog = page.getByRole('dialog', { name: 'Media viewer' })
  await expect(dialog).toContainText('1401 / 2000')
  await dialog.getByRole('button', { name: 'Close media viewer' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator(`[data-media-id="${distant.id}"]`)).toBeFocused()
  expect(await page.locator('[data-media-tile]').count()).toBeLessThan(200)
  expect(await scroller(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(1000)
  await page.goBack()
  await expect(page).toHaveURL(`${corpus.origin}/`)
})

test('fullscreen video resumes, saves, owns its arrow keys and clears filters on its post link', async ({
  page,
  corpus,
}) => {
  const data = await inventory(page, corpus, 'view=videos')
  const item = data.items.find((piece) => piece.post_id === postId(1) && !piece.removed)!
  expect(
    (
      await page.request.put(
        `${corpus.origin}${API_PATH}/media/${encodeURIComponent(item.id)}/position`,
        { data: { seconds: 7, duration: item.duration_s } },
      )
    ).ok(),
  ).toBe(true)
  await openMedia(
    page,
    corpus,
    `view=videos&order=oldest&fav=1&open=${encodeURIComponent(item.id)}`,
  )
  const dialog = page.getByRole('dialog', { name: 'Media viewer' })
  const video = dialog.locator('video')
  await readyPlayer(video)
  await video.evaluate((element: HTMLMediaElement) => {
    element.pause()
  })
  await expect
    .poll(() => video.evaluate((element: HTMLMediaElement) => element.currentTime))
    .toBeGreaterThanOrEqual(7)
  await expect(dialog).toContainText('Resumed at 0:07')
  await expectCenteredSteps(dialog)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectCenteredSteps(dialog)
  await page.setViewportSize({ width: 640, height: 320 })
  await expectCenteredSteps(dialog)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const address = page.url()
  await video.focus()
  await page.keyboard.press('ArrowRight')
  expect(page.url()).toBe(address)
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect
    .poll(() => video.evaluate((element: HTMLMediaElement) => element.currentTime))
    .toBe(0)
  await expect
    .poll(
      async () =>
        (await inventory(page, corpus, 'view=videos')).items.find((piece) => piece.id === item.id)
          ?.position_s,
    )
    .toBe(0)
  await expect(dialog.getByRole('button', { name: 'Start over', exact: true })).toHaveCount(0)
  await expectCenteredSteps(dialog)
  await video.evaluate((element: HTMLMediaElement) => {
    element.currentTime = 12
  })
  await expect
    .poll(
      async () =>
        (await inventory(page, corpus, 'view=videos')).items.find((piece) => piece.id === item.id)
          ?.position_s,
    )
    .toBeCloseTo(12, 1)
  await dialog.getByRole('link', { name: 'Media post 01', exact: true }).click()
  await expect(pane(page, 'posts').getByRole('heading', { level: 1 })).toHaveText('Media post 01')
  expect(new URL(page.url()).search).toBe('')
  await expect(dialog).toHaveCount(0)
  await tab(page, 'Media')
  await expect(dialog).toHaveCount(0)
})

test('direct Media favorites use shared post metadata without detail fan-out and survive reload', async ({
  page,
  corpus,
}) => {
  await resetMarks(page, corpus, 2, false)
  const details: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'GET' && /\/posts\//.test(new URL(request.url()).pathname))
      details.push(request.url())
  })
  try {
    const data = await openMedia(page, corpus, 'view=images')
    const item = data.items.find((piece) => piece.post_id === postId(2))!
    const tile = page.locator(`[data-media-tile="${item.id}"]`)
    await tile.hover()
    await tile.getByRole('button', { name: 'Add to favorites' }).click()
    await expect(tile.getByRole('button', { name: 'Remove from favorites' })).toBeEnabled()
    await expect.poll(async () => (await detail(page, corpus, 2)).favorite).toBe(true)
    expect(details).toEqual([])
    await page.reload()
    await expect(tile.getByRole('button', { name: 'Remove from favorites' })).toBeVisible()
  } finally {
    await resetMarks(page, corpus, 2)
  }
})

test('removing a favorite keeps the viewer and its order until the grid regains focus', async ({
  page,
  corpus,
}) => {
  await resetMarks(page, corpus, 2)
  try {
    const data = await openMedia(page, corpus, 'view=images&fav=1')
    const first = data.items.findIndex((item) => item.post_id === postId(2))
    const item = data.items[first]!
    const next = data.items[first + 1]!
    expect(next.post_id).toBe(item.post_id)
    const tile = page.locator(`[data-media-tile="${item.id}"]`)
    await expect(
      tile.getByRole('button', { name: 'Remove from favorites · Media post 02', exact: true }),
    ).toBeVisible()
    await tile.locator('[data-media-id]').click()
    const dialog = page.getByRole('dialog', { name: 'Media viewer' })
    const remove = dialog.getByRole('button', { name: 'Remove from favorites' })
    const add = dialog.getByRole('button', { name: 'Add to favorites' })
    await remove.click()
    await expect(add).toBeEnabled()
    await expect(dialog).toBeFocused()
    await expect.poll(async () => (await detail(page, corpus, 2)).favorite).toBe(false)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => new URL(page.url()).searchParams.get('open')).toBe(next.id)
    await expect(dialog).toContainText(`${first + 2} / ${data.items.length}`)
    await add.click()
    await expect(remove).toBeEnabled()
    await expect.poll(async () => (await detail(page, corpus, 2)).favorite).toBe(true)
    await remove.click()
    await expect(add).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(tile).toHaveCount(0)
    await expect.poll(() => new URL(page.url()).searchParams.has('open')).toBe(false)
    await expect(page.locator('[data-media-id]:focus')).toHaveCount(1)
    await page.locator('[data-media-id]:focus').click()
    await expect(dialog).toBeVisible()
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => new URL(page.url()).searchParams.has('open')).toBe(false)
  } finally {
    await resetMarks(page, corpus, 2)
  }
})

test('a favorite removed on Posts refreshes hidden Media before its filtered pane returns', async ({
  page,
  corpus,
}) => {
  await resetMarks(page, corpus, 2)
  try {
    const data = await openMedia(page, corpus, 'view=images&fav=1')
    const item = data.items.find((piece) => piece.post_id === postId(2))!
    await page.locator(`[data-media-id="${item.id}"]`).click()
    await page.getByRole('dialog').getByRole('link', { name: 'Media post 02', exact: true }).click()
    let held = false
    await page.route(`**/api/authors/${AUTHOR}/media*`, async (route) => {
      held = true
      await delay(450)
      await route.continue()
    })
    await page
      .getByRole('region', { name: 'Selected post' })
      .getByRole('button', { name: 'Remove from favorites', exact: true })
      .click()
    await expect.poll(async () => (await detail(page, corpus, 2)).favorite).toBe(false)
    expect(held, 'Hidden Media has no active query subscription').toBe(false)
    await page.getByRole('link', { name: 'Media', exact: true }).click()
    await expect.poll(() => held).toBe(true)
    await expect(pane(page, 'posts')).toHaveAttribute('inert', '')
    await expect(pane(page, 'media')).not.toHaveAttribute('data-shown', '')
    await expect(pane(page, 'media')).toHaveAttribute('data-shown', '')
    for (const piece of data.items.filter((candidate) => candidate.post_id === postId(2)))
      await expect(page.locator(`[data-media-id="${piece.id}"]`)).toHaveCount(0)
  } finally {
    await resetMarks(page, corpus, 2)
  }
})

test('the grid and fullscreen hearts use current access after a post unlocks', async ({
  page,
  corpus,
}) => {
  await resetMarks(page, corpus, 2, false)
  try {
    const url = `${corpus.origin}${API_PATH}/posts/${postId(2)}`
    await page.route(url, async (route) => {
      const post = await detail(page, corpus, 2)
      await route.fulfill({ json: { ...post, access: 'locked', body_html: '', media: [] } })
    })
    await page.goto(`${corpus.origin}/a/${AUTHOR}/p/${postId(2)}`)
    await expect(pane(page, 'posts').getByRole('heading', { level: 1 })).toHaveText('Media post 02')
    await tab(page, 'Media')
    const item = (await inventory(page, corpus)).items.find(
      (piece) => piece.post_id === postId(2) && piece.kind === 'images',
    )!
    const tile = page.locator(`[data-media-tile="${item.id}"]`)
    await tile.hover()
    await tile.getByRole('button', { name: 'Add to favorites' }).click()
    await expect(tile.getByRole('button', { name: 'Remove from favorites' })).toBeEnabled()
    expect((await detail(page, corpus, 2)).favorite).toBe(true)
    await page.locator(`[data-media-id="${item.id}"]`).click()
    const dialog = page.getByRole('dialog', { name: 'Media viewer' })
    await dialog.getByRole('button', { name: 'Remove from favorites' }).click()
    await expect(dialog.getByRole('button', { name: 'Add to favorites' })).toBeEnabled()
    expect((await detail(page, corpus, 2)).favorite).toBe(false)
  } finally {
    await resetMarks(page, corpus, 2)
  }
})

test('a favorite removed in Media updates the retained filtered Posts list and counters', async ({
  page,
  corpus,
}) => {
  await resetMarks(page, corpus, 2)
  try {
    await page.goto(`${corpus.origin}/a/${AUTHOR}/p/${postId(2)}?fav=1`)
    await expect(pane(page, 'posts').getByRole('heading', { level: 1 })).toHaveText('Media post 02')
    await tab(page, 'Media')
    const item = (await inventory(page, corpus)).items.find(
      (piece) => piece.post_id === postId(2) && piece.kind === 'images',
    )!
    const tile = page.locator(`[data-media-tile="${item.id}"]`)
    await tile.hover()
    await tile.getByRole('button', { name: 'Remove from favorites' }).click()
    await expect.poll(async () => (await detail(page, corpus, 2)).favorite).toBe(false)
    await tab(page, 'Posts')
    await expect(pane(page, 'posts').locator(`[data-post-id="${postId(2)}"]`)).toHaveCount(0)
    await expect(pane(page, 'posts').getByRole('heading', { level: 1 })).toHaveText('Media post 02')
    await expect(
      page
        .getByRole('region', { name: 'Selected post' })
        .getByRole('button', { name: 'Add to favorites', exact: true }),
    ).toBeEnabled()
  } finally {
    await resetMarks(page, corpus, 2)
  }
})
