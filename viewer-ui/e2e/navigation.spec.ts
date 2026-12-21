import type { Locator, Page } from '@playwright/test'

import type { FilterFacets } from '../src/library/model/api.gen'
import { actualAuthors, card, expect, openAuthors, origin, test } from './fixtures'
import { openMobileSidebar, sheet } from './mobile-sidebar-fixtures'
import { requireFixture } from './required-fixture'

const tab = (page: Page, name: 'Posts' | 'Media') =>
  page.getByRole('navigation', { name: 'Author', exact: true }).getByRole('link', { name })
const button = (parent: Page | Locator, name: string) =>
  parent.getByRole('button', { name, exact: true })
const help = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' })
const picker = (page: Page) => page.getByRole('button', { name: / · Authors$/ })
const address = (page: Page) => new URL(page.url())

async function openLibrary(page: Page) {
  const authors = await actualAuthors(page)
  const author = requireFixture(authors.find((item) => item.posts > 0))
  await openAuthors(page)
  await card(page, author).click()
  await expect(tab(page, 'Posts')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[aria-label="Selected post"]')).toBeVisible()
  return author.name
}

test('the packaged app serves the local logo and Inter under the strict content policy', async ({
  page,
}) => {
  await openAuthors(page)
  const icon = await page.locator('link[rel=icon]').getAttribute('href')
  const font = await page.locator('link[as=font]').getAttribute('href')
  for (const [href, mime] of [
    [icon, 'image/svg+xml'],
    [font, 'font/woff2'],
  ] as const) {
    expect(href).toMatch(/^\/assets\//)
    const response = await page.request.get(new URL(requireFixture(href), origin()).href)
    expect(response.ok()).toBe(true)
    expect(response.headers()['content-type']).toContain(mime)
    expect((await response.body()).length).toBeGreaterThan(500)
  }
  await expect(page.getByRole('link', { name: 'Boosty Library' }).locator('img')).toHaveAttribute(
    'src',
    requireFixture(icon),
  )
  const loaded = await page.evaluate(async () => {
    const faces = await document.fonts.load('600 16px Inter')
    return (
      faces.some((face) => face.status === 'loaded') &&
      getComputedStyle(document.body).fontFamily.startsWith('Inter')
    )
  })
  expect(loaded).toBe(true)
})

for (const [width, height, colorScheme] of [
  [1440, 1000, 'dark'],
  [390, 844, 'light'],
  [320, 480, 'dark'],
] as const) {
  test(`navigation, help and author choices fit ${width}px in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    await openLibrary(page)
    const header = page.getByRole('banner')
    await expect(header).toHaveCSS('height', width < 768 ? '48px' : '56px')
    expect(
      await header.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1)
    for (const control of [
      picker(page),
      tab(page, 'Posts'),
      tab(page, 'Media'),
      button(header, 'Keyboard shortcuts'),
    ]) {
      await expect(control).toBeInViewport({ ratio: 1 })
    }
    await button(header, 'Keyboard shortcuts').click()
    await expect(help(page)).toBeVisible()
    await expect(help(page)).toBeInViewport({ ratio: 0.99 })
    await expect(help(page).locator('dt')).toHaveCount(9)
    const bounds = requireFixture(await help(page).boundingBox())
    expect(bounds.width).toBeCloseTo(Math.min(width - 24, 440), 0)
    const before = page.url()
    await page.keyboard.press('j')
    await page.keyboard.press('/')
    expect(page.url()).toBe(before)
    await page.keyboard.press('Escape')
    await expect(help(page)).toBeHidden()
    await expect(button(header, 'Keyboard shortcuts')).toBeFocused()
    await page.keyboard.press('Shift+Slash')
    await expect(help(page)).toBeVisible()
    await page.mouse.click(4, 4)
    await expect(help(page)).toBeHidden()
    await picker(page).click()
    const authors = page.getByRole('dialog', { name: 'Authors', exact: true })
    await expect(authors).toBeInViewport({ ratio: 0.99 })
    await expect(authors.getByRole('button', { pressed: true })).toBeFocused()
    await page.keyboard.press('Shift+Slash')
    await expect(help(page)).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(picker(page)).toBeFocused()
  })
}

for (const moveFocus of [false, true]) {
  const target = moveFocus ? 'the chosen link' : 'the current author'
  test(`opening the author picker from a deep link focuses ${target} after loading`, async ({
    page,
  }) => {
    const author = requireFixture((await actualAuthors(page)).find((item) => item.posts > 0))
    let release!: () => void
    const delay = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/authors', async (route) => {
      await delay
      await route.continue()
    })
    const dialog = page.getByRole('dialog', { name: 'Authors', exact: true })
    const link = dialog.getByRole('link', { name: 'All authors' })
    try {
      await page.goto(origin() + '/a/' + encodeURIComponent(author.name) + '/media')
      await picker(page).click()
      await expect(dialog.getByRole('status')).toBeVisible()
      if (moveFocus) await link.focus()
    } finally {
      release()
    }
    const current = dialog.getByRole('button', { pressed: true })
    await expect(current).toBeVisible()
    await expect(moveFocus ? link : current).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(picker(page)).toBeFocused()
  })
}

test('arrow keys select remembered tabs and an author change keeps only the tab', async ({
  page,
}) => {
  const name = await openLibrary(page)
  await page.goto(origin() + '/a/' + encodeURIComponent(name) + '/media?view=images&order=oldest')
  await expect(tab(page, 'Media')).toHaveAttribute('aria-current', 'page')
  await tab(page, 'Media').press('ArrowLeft')
  await expect(tab(page, 'Posts')).toHaveAttribute('aria-current', 'page')
  await tab(page, 'Posts').press('End')
  await expect(tab(page, 'Media')).toHaveAttribute('aria-current', 'page')
  expect(address(page).searchParams.get('view')).toBe('images')
  await picker(page).click()
  const authors = page.getByRole('dialog', { name: 'Authors', exact: true })
  await authors.locator('button[aria-pressed="false"]').first().click()
  await expect(authors).toBeHidden()
  await expect(page).toHaveURL(/\/a\/[^/]+\/media$/)
  expect(address(page).pathname).not.toContain('/a/' + encodeURIComponent(name) + '/')
  await expect(tab(page, 'Media')).toHaveAttribute('aria-current', 'page')
  await picker(page).click()
  await authors.getByRole('link', { name: 'All authors' }).click()
  await expect(page.getByRole('heading', { name: 'Authors', exact: true })).toBeVisible()
})

test('filters preserve repeated values, counts, sort and history, including an empty search', async ({
  page,
}) => {
  const name = await openLibrary(page)
  await page.goto(origin() + '/a/' + encodeURIComponent(name) + '?order=oldest')
  const search = page.getByRole('textbox', { name: 'Search posts' })
  await search.press('Shift+Slash')
  await expect(search).toHaveValue('?')
  await expect(help(page)).toBeHidden()
  await search.press('Escape')
  const kinds = button(page, 'Media type')
  await kinds.press('End')
  const choices = page.getByRole('group', { name: 'Media type', exact: true })
  await expect(button(choices, 'Audio')).toBeFocused()
  await button(choices, 'Audio').press('Enter')
  await button(choices, 'Photos').click()
  await expect
    .poll(() => address(page).searchParams.getAll('kind').sort())
    .toEqual(['audio', 'images'])
  await expect(choices).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(kinds).toBeFocused()
  const response = await page.request.get(
    origin() + '/api/authors/' + encodeURIComponent(name) + '/post-facets?kind=audio&kind=images',
  )
  expect(response.ok()).toBe(true)
  const facets = (await response.json()) as FilterFacets
  const tags = facets.tags.slice(0, 2)
  expect(tags.length).toBe(2)
  await button(page, 'Tags').click()
  const menu = page.getByRole('group', { name: 'Tags', exact: true })
  for (const { tag, count } of tags) {
    await expect(button(menu, tag)).toHaveText(new RegExp(count + '$'))
    await expect(button(menu, tag)).toHaveAccessibleDescription(count.toLocaleString('en-US'))
    await button(menu, tag).click()
  }
  await expect
    .poll(() => address(page).searchParams.getAll('tag'))
    .toEqual(tags.map((row) => row.tag))
  await page.keyboard.press('Escape')
  await page.reload()
  for (const { tag } of tags) await expect(button(page, 'Remove ' + tag)).toBeVisible()
  await button(page, 'Clear filters').click()
  await expect.poll(() => address(page).search).toBe('?order=oldest')
  await page.goBack()
  await expect(button(page, 'Clear filters')).toBeVisible()
  await search.fill('no-such-post-9375')
  await expect(page.getByRole('heading', { name: /No posts match/ })).toBeVisible()
  await button(page, 'Clear search').click()
  await expect(search).toHaveValue('')
  await expect(button(page, 'Clear filters')).toBeVisible()
  expect(address(page).searchParams.getAll('kind')).toHaveLength(2)
})

test('Escape clears the tag search, then dismisses its menu before the mobile sidebar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openLibrary(page)
  await openMobileSidebar(page)
  const tags = button(sheet(page), 'Tags')
  await tags.click()
  const search = page.getByRole('searchbox', { name: 'Search tags' })
  await search.fill('empty-tag-search-77')
  await expect(page.getByText('No matching tags')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(sheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()
  await expect(tags).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
})

test('filter and month menus yield to help and search without changing the open post', async ({
  page,
}) => {
  await openLibrary(page)
  const current = page.url()
  await button(page, 'Media type').click()
  const types = page.getByRole('dialog', { name: 'Media type' })
  await expect(types).toBeVisible()
  await page.keyboard.press('j')
  await expect(types).toBeVisible()
  await page.keyboard.press('Shift+Slash')
  await expect(help(page)).toBeVisible()
  await expect(types).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(help(page)).toBeHidden()
  await page
    .getByRole('button', { name: /^Jump to month,/ })
    .first()
    .click()
  const months = page.getByRole('menu', { name: 'Jump to month' })
  await expect(months).toBeVisible()
  await page.keyboard.press('/')
  await expect(page.getByRole('textbox', { name: 'Search posts' })).toBeFocused()
  await expect(months).toBeHidden()
  await button(page, 'Tags').click()
  const search = page.getByRole('searchbox', { name: 'Search tags' })
  await expect(search).toBeFocused()
  await page.keyboard.press('Shift+Slash')
  await expect(search).toHaveValue('?')
  await expect(help(page)).toBeHidden()
  expect(page.url()).toBe(current)
})

test('mobile empty results reopen the post search when cleared', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openLibrary(page)
  const url = address(page)
  url.search = 'fav=1&tag=nonexistent-tag-7723&q=empty-search-7123'
  await page.goto(url.href)
  await button(page, 'Clear search').click()
  const search = sheet(page).getByRole('textbox', { name: 'Search posts' })
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(search).not.toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
  await button(page, 'Reset all filters').click()
  await expect(search).toBeFocused()
  await expect.poll(() => address(page).search).toBe('')
})

test('a tag search draft belongs to one opening even after browser history hides Media', async ({
  page,
}) => {
  await openLibrary(page)
  await tab(page, 'Media').click()
  const tags = button(page.getByRole('region', { name: 'Author media' }), 'Tags')
  await tags.click()
  const search = page.getByRole('searchbox', { name: 'Search tags' })
  await search.fill('empty-tag-search-77')
  await page.goBack()
  await expect(tab(page, 'Posts')).toHaveAttribute('aria-current', 'page')
  await page.goForward()
  await expect(tab(page, 'Media')).toHaveAttribute('aria-current', 'page')
  await tags.click()
  await expect(search).toHaveValue('')
})

test('long selected tags leave the gallery and reset action reachable on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  const author = await openLibrary(page)
  const url = new URL('/a/' + encodeURIComponent(author) + '/media', origin())
  for (let n = 0; n < 16; n++) url.searchParams.append('tag', 'long-tag-'.repeat(7) + n)
  await page.goto(url.href)
  const grid = page.locator('[data-media-scroller]')
  await expect(grid).toBeVisible()
  await expect.poll(() => grid.evaluate((element) => element.clientHeight)).toBeGreaterThan(120)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await button(page, 'Clear filters').click()
  await expect.poll(() => address(page).search).toBe('')
  await expect(grid).toBeVisible()
})
