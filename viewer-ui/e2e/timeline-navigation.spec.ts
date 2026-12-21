import type { Page } from '@playwright/test'

import { chooseKind, chooseStatus, chooseTag, toggleKind } from './filter-controls'
import { expect, openAuthors, origin, test } from './fixtures'
import { openMobileSidebar } from './mobile-sidebar-fixtures'
import { requireFixture } from './required-fixture'
import {
  API_PATH,
  AUTHOR_PATH,
  actualPosts,
  actualTags,
  expectRows,
  expectSelected,
  pane,
  postPath,
  row,
  rows,
  sidebar,
} from './timeline-fixtures'

async function expectSidebarArtwork(page: Page): Promise<void> {
  await expect
    .poll(() =>
      sidebar(page)
        .locator('[data-post-list]')
        .evaluate((scroller) => {
          const clip = scroller.getBoundingClientRect()
          const images = [...scroller.querySelectorAll('img')].map((image) => {
            const bounds = image.getBoundingClientRect()
            const visible =
              Math.max(0, clip.top, bounds.top) <
                Math.min(innerHeight, clip.bottom, bounds.bottom) &&
              Math.max(0, clip.left, bounds.left) < Math.min(innerWidth, clip.right, bounds.right)
            return {
              source: image.currentSrc || image.src,
              visible,
              required: visible || image.loading !== 'lazy',
              decoded: image.complete && image.naturalWidth > 0,
            }
          })
          return {
            hasVisible: images.some((image) => image.visible),
            pending: images
              .filter((image) => image.required && !image.decoded)
              .map((image) => image.source),
          }
        }),
    )
    .toEqual({ hasVisible: true, pending: [] })
}

for (const width of [1440, 390]) {
  for (const colorScheme of ['dark', 'light'] as const) {
    test(`${width}px ${colorScheme}: an author card opens its newest post with the timeline`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 })
      await page.emulateMedia({ colorScheme })
      const posts = await actualPosts(page)
      await openAuthors(page)
      await page.getByRole('link', { name: 'Pixel Forge', exact: true }).click()
      await expectSelected(page, requireFixture(posts.rows[0]))
      await openMobileSidebar(page)
      await expect(row(page, requireFixture(posts.rows[0]).id)).toHaveAttribute(
        'aria-current',
        'page',
      )
      await expectRows(page, posts.rows)
      await expect(page.getByRole('main', { includeHidden: true })).toHaveCount(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1),
      ).toBe(true)
      const locked = posts.rows.find((post) => post.access === 'locked')!
      await expect(row(page, locked.id)).toContainText(locked.tier!)
      await expect(row(page, locked.id)).toContainText(/locked/i)
      await expectSidebarArtwork(page)
      const screenshot = testInfo.outputPath(`timeline-${width}-${colorScheme}.png`)
      await page.screenshot({ path: screenshot })
      await testInfo.attach(`timeline-${width}-${colorScheme}`, {
        path: screenshot,
        contentType: 'image/png',
      })
    })
  }
}

test('oldest-first entry respects the filtered order and does not add a redirect history entry', async ({
  page,
}) => {
  const posts = await actualPosts(page, 'unseen=1&order=oldest')
  expect(posts.rows.length).toBeGreaterThan(1)
  await openAuthors(page)
  await page.goto(`${origin()}${AUTHOR_PATH}?unseen=1&order=oldest`)
  await expectSelected(page, requireFixture(posts.rows[0]))
  await expectRows(page, posts.rows)
  await expect(
    sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(sidebar(page).getByRole('combobox', { name: 'Sort order' })).toHaveValue('oldest')
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Authors', exact: true })).toBeVisible()
})

test('each media and state control filters the real indexed list', async ({ page }) => {
  const cases = [
    { group: 'Media type', label: 'Videos', query: 'kind=videos' },
    { group: 'Media type', label: 'Photos', query: 'kind=images' },
    { group: 'Media type', label: 'Audio', query: 'kind=audio' },
    { group: 'Media type', label: 'Files', query: 'kind=files' },
    { group: 'Status', label: 'Unseen', query: 'unseen=1' },
    { group: 'Status', label: 'Favorites', query: 'fav=1' },
    { group: 'Status', label: 'Locked', query: 'locked=1' },
    { group: 'Status', label: 'Not fully downloaded', query: 'incomplete=1' },
  ] as const
  const unfiltered = await actualPosts(page)
  for (const choice of cases) {
    await page.goto(`${origin()}${AUTHOR_PATH}`)
    await expectSelected(page, requireFixture(unfiltered.rows[0]))
    if (choice.group === 'Media type') await chooseKind(page, choice.label)
    else await chooseStatus(page, choice.label)
    const expected = await actualPosts(page, choice.query)
    await expectRows(page, expected.rows)
    const [entry] = new URLSearchParams(choice.query)
    const [key, value] = requireFixture(entry)
    await expect.poll(() => new URL(page.url()).searchParams.get(key)).toBe(value)
    await expect(
      sidebar(page).getByRole('button', { name: `Remove ${choice.label}` }),
    ).toBeVisible()
    await sidebar(page).getByRole('button', { name: choice.group, exact: true }).click()
    await expect(
      page
        .getByRole('group', { name: choice.group, exact: true })
        .getByRole('button', { name: choice.label, exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
  }
})

test('combined filters survive reload, copied addresses, Back and Forward', async ({ page }) => {
  const tag = requireFixture((await actualTags(page))[0]).tag
  await page.goto(`${origin()}${AUTHOR_PATH}`)
  await chooseKind(page, 'Videos')
  await sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }).click()
  await chooseTag(page, tag)
  const expected = await actualPosts(
    page,
    new URLSearchParams({ kind: 'videos', unseen: '1', tag }).toString(),
  )
  await expectRows(page, expected.rows)
  const copied = page.url()
  await page.reload()
  await expectRows(page, expected.rows)
  await expect(
    sidebar(page).getByRole('button', { name: `Remove ${tag}`, exact: true }),
  ).toContainText(tag)
  await expect(
    sidebar(page).getByRole('button', { name: 'Remove Videos', exact: true }),
  ).toBeVisible()
  await expect(
    sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.goto(origin())
  await page.goto(copied)
  await expectRows(page, expected.rows)
  await sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.has('unseen')).toBe(false)
  await page.goBack()
  await expectRows(page, expected.rows)
  await expect(
    sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.goForward()
  await expect(
    sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false')
})

test('clearing all eight filters keeps a valid selected post outside the result', async ({
  page,
}) => {
  const posts = await actualPosts(page)
  const selected = requireFixture(posts.rows[0])
  const query = new URLSearchParams({
    q: 'no-such-library-text-98765',
    kind: 'videos',
    unseen: '1',
    fav: '1',
    tag: 'devlog',
    locked: '1',
    incomplete: '1',
    order: 'oldest',
  })
  await page.goto(`${origin()}${postPath(selected.id, query.toString())}`)
  await expect(pane(page).getByRole('heading', { level: 2 })).toHaveText(
    'No posts match “no-such-library-text-98765”',
  )
  expect(new URL(page.url()).pathname).toBe(postPath(selected.id))
  await expect(rows(page)).toHaveCount(0)
  await expect(sidebar(page)).toContainText(/no posts match/i)
  await pane(page).getByRole('button', { name: 'Reset all filters', exact: true }).click()
  await expect.poll(() => new URL(page.url()).search).toBe('')
  await expectRows(page, posts.rows)
  await expectSelected(page, selected)
  await expect(row(page, selected.id)).toHaveAttribute('aria-current', 'page')
})

test('selecting a row preserves filters and Back restores the previous post', async ({ page }) => {
  const posts = await actualPosts(page, 'kind=videos')
  expect(posts.rows.length).toBeGreaterThan(1)
  const initial = requireFixture(posts.rows[0])
  const next = requireFixture(posts.rows[1])
  await page.goto(`${origin()}${postPath(initial.id, 'kind=videos')}`)
  await expectSelected(page, initial)
  await row(page, next.id).click()
  await expectSelected(page, next)
  expect(new URL(page.url()).searchParams.get('kind')).toBe('videos')
  await page.goBack()
  await expectSelected(page, initial)
  await expect(row(page, initial.id)).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: 'Authors', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Authors', exact: true })).toBeVisible()
  expect(new URL(page.url()).search).toBe('')
})

test('typing shows the real title and body search runs while clearing restores all rows', async ({
  page,
}) => {
  await page.goto(`${origin()}${AUTHOR_PATH}`)
  const search = sidebar(page).getByRole('textbox', { name: 'Search posts' })
  for (const query of ['Pixel', 'прототип', 'шейдер']) {
    await search.fill(query)
    const expected = await actualPosts(page, new URLSearchParams({ q: query }).toString())
    expect(expected.rows.length).toBeGreaterThan(0)
    await expectRows(page, expected.rows)
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(query)
    for (const post of expected.rows) {
      const hits = [...post.match!.title, ...(post.match!.text ?? [])]
        .filter((run) => run.matched)
        .map((run) => run.text)
      expect(hits.length).toBeGreaterThan(0)
      await expect(row(page, post.id).locator('mark')).toHaveText(hits)
    }
  }
  await search.fill('')
  await expectRows(page, (await actualPosts(page)).rows)
  await expect.poll(() => new URL(page.url()).searchParams.has('q')).toBe(false)
})

test('a delayed obsolete search cannot replace the newest search result', async ({ page }) => {
  const oldResult = await actualPosts(page, 'q=Pixel')
  const newResult = await actualPosts(page, 'q=прототип')
  let release: () => void = () => {}
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  let oldRequests = 0
  let oldReplyFinished = false
  await page.route(`**${API_PATH}/posts?*`, async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q')
    if (query === 'Pixel') {
      oldRequests += 1
      await delayed
      try {
        await route.fulfill({ json: oldResult })
      } finally {
        oldReplyFinished = true
      }
    } else if (query === 'прототип') await route.fulfill({ json: newResult })
    else await route.continue()
  })
  await page.goto(`${origin()}${AUTHOR_PATH}`)
  const search = sidebar(page).getByRole('textbox', { name: 'Search posts' })
  try {
    await search.fill('Pixel')
    await expect.poll(() => oldRequests).toBe(1)
    await search.fill('прототип')
    await expectRows(page, newResult.rows)
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('прототип')
  } finally {
    release()
  }
  await expect.poll(() => oldReplyFinished).toBe(true)
  await expectRows(page, newResult.rows)
  await expect(search).toHaveValue('прототип')
  await expect(pane(page)).toBeVisible()
})

test('Back and Forward restore the search input and cancel unsent typing', async ({ page }) => {
  await page.goto(`${origin()}${AUTHOR_PATH}`)
  const search = sidebar(page).getByRole('textbox', { name: 'Search posts' })
  await search.fill('Pixel')
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Pixel')
  await sidebar(page).getByRole('button', { name: 'Unseen posts', exact: true }).click()
  await search.fill('прототип')
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('прототип')
  await page.goBack()
  await expect(search).toHaveValue('Pixel')
  await expectRows(page, (await actualPosts(page, 'q=Pixel')).rows)
  await page.goForward()
  await expect(search).toHaveValue('прототип')
  await expectRows(page, (await actualPosts(page, 'q=прототип&unseen=1')).rows)
  await search.fill('unsent text')
  await page.goBack()
  await expect(search).toHaveValue('Pixel')
  await expectRows(page, (await actualPosts(page, 'q=Pixel')).rows)
  await page.waitForTimeout(300)
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Pixel')
})

test('Clear search discards unsent text without dropping a media filter', async ({ page }) => {
  const posts = await actualPosts(page)
  await page.goto(`${origin()}${AUTHOR_PATH}`)
  await expectSelected(page, requireFixture(posts.rows[0]))
  await chooseKind(page, 'Videos')
  const search = sidebar(page).getByRole('textbox', { name: 'Search posts' })
  await search.fill('unsent search text')
  expect(new URL(page.url()).searchParams.has('q')).toBe(false)
  await sidebar(page).getByRole('button', { name: 'Clear the search', exact: true }).click()
  await expect(search).toHaveValue('')
  await page.waitForTimeout(300)
  expect(new URL(page.url()).search).toBe('?kind=videos')
  await expectRows(page, (await actualPosts(page, 'kind=videos')).rows)
  await sidebar(page).getByRole('button', { name: 'Remove Videos' }).click()
  await expectRows(page, posts.rows)
})

test('multiple choices remain in the copied URL until the three filter groups are cleared', async ({
  page,
}) => {
  const tags = await actualTags(page)
  const first = requireFixture(tags[0]).tag
  const second = requireFixture(tags[1]).tag
  await page.goto(`${origin()}${AUTHOR_PATH}?q=Pixel&order=oldest`)
  await chooseKind(page, 'Videos')
  await toggleKind(page, 'Photos')
  await chooseStatus(page, 'Favorites')
  await chooseTag(page, first)
  await sidebar(page).getByRole('button', { name: 'Tags', exact: true }).click()
  await page
    .getByRole('group', { name: 'Tags', exact: true })
    .getByRole('button', { name: second, exact: true })
    .click()
  await page.keyboard.press('Escape')
  await expect.poll(() => new URL(page.url()).searchParams.getAll('tag')).toEqual([first, second])
  const address = new URL(page.url())
  expect(address.searchParams.getAll('kind')).toEqual(['videos', 'images'])
  expect(address.searchParams.get('fav')).toBe('1')
  const filtered = await actualPosts(page, address.searchParams.toString())
  await expectRows(page, filtered.rows)
  await page.reload()
  for (const choice of ['Videos', 'Photos', 'Favorites', first, second]) {
    await expect(
      sidebar(page).getByRole('button', { name: `Remove ${choice}`, exact: true }),
    ).toBeVisible()
  }
  await expectRows(page, filtered.rows)
  await sidebar(page).getByRole('button', { name: 'Clear filters', exact: true }).click()
  await expect
    .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
    .toEqual({ q: 'Pixel', order: 'oldest' })
  await expectRows(page, (await actualPosts(page, 'q=Pixel&order=oldest')).rows)
})
