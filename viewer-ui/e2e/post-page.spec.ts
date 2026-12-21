import {
  API_PATH,
  POSTS,
  author,
  detail,
  expect,
  list,
  openPost,
  pane,
  postPath,
  readyPlayer,
  sidebar,
  test,
} from './post-fixtures'
import { requireFixture } from './required-fixture'

for (const colorScheme of ['dark', 'light'] as const) {
  test(`${colorScheme}: the complete page keeps authored order, links and downloaded history`, async ({
    page,
    corpus,
  }, info) => {
    await page.emulateMedia({ colorScheme })
    const post = await openPost(page, corpus, POSTS.reader, 'tag=pager')
    const body = pane(page).locator('.post-body')
    await expect(body.getByRole('heading', { name: 'A complete reading page' })).toBeVisible()
    await expect(body.getByRole('heading', { name: 'A complete reading page' })).toHaveCSS(
      'font-size',
      '18px',
    )
    await expect(body.getByRole('heading', { name: 'A complete reading page' })).toHaveCSS(
      'font-weight',
      '500',
    )
    const paragraph = body.locator('p').first()
    await expect(paragraph).toHaveCSS('line-height', '24.75px')
    await expect(paragraph).toHaveCSS('margin-bottom', '12px')
    await expect(body.getByRole('link', { name: 'External reference' })).toHaveCSS(
      'text-decoration-line',
      'underline',
    )
    await expect(pane(page).locator('header time')).toHaveText('1 Nov 2026')
    await expect(pane(page).getByRole('link', { name: 'Boosty', exact: true })).toHaveAttribute(
      'href',
      post.boosty_url,
    )
    await expect(body.locator('img, audio, video')).toHaveCount(5)
    expect(
      await body
        .locator('img, audio, video')
        .evaluateAll((nodes) => nodes.map((node) => node.tagName)),
    ).toEqual(['IMG', 'AUDIO', 'IMG', 'VIDEO', 'IMG'])
    const retainedFile = requireFixture(
      post.media.find((item) => item.kind === 'files' && item.removed),
    )
    const retainedCard = body.locator('.removed-media [data-file-card]')
    await expect(retainedCard).toHaveAttribute('data-media-id', retainedFile.id)
    await expect(retainedCard.locator('.file-name')).toHaveText(
      requireFixture(retainedFile.path.split('/').at(-1)),
    )
    await expect(body).toContainText('File not downloaded: missing.txt')
    await expect(body.getByRole('link', { name: 'External reference' })).toHaveAttribute(
      'target',
      '_blank',
    )
    await expect(body.getByRole('link', { name: 'External reference' })).toHaveAttribute(
      'rel',
      /noreferrer/,
    )
    await expect
      .poll(() =>
        body
          .locator('img')
          .evaluateAll((images) =>
            images.every(
              (image) =>
                (image as HTMLImageElement).complete &&
                (image as HTMLImageElement).naturalWidth > 0,
            ),
          ),
      )
      .toBe(true)
    await expect(pane(page)).toHaveCSS('container-name', 'main')
    const pager = pane(page).getByRole('navigation', { name: 'Post navigation' })
    const bounds = await pager.getByRole('link').evaluateAll((links) =>
      links.map((link) => ({
        x: link.getBoundingClientRect().x,
        y: link.getBoundingClientRect().y,
      })),
    )
    expect(bounds).toHaveLength(2)
    const previousBounds = requireFixture(bounds[0])
    const nextBounds = requireFixture(bounds[1])
    expect(Math.abs(previousBounds.y - nextBounds.y)).toBeLessThan(1)
    expect(nextBounds.x).toBeGreaterThan(previousBounds.x)
    expect((await detail(page, corpus, POSTS.reader)).seen).toBe(false)
    await pane(page).evaluate((element) => {
      element.scrollTop = 0
    })
    await info.attach(`reader-${colorScheme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await body.getByRole('link', { name: 'Another saved post' }).click()
    await expect(pane(page).getByRole('heading', { level: 1 })).toHaveText('Earlier tied post')
    expect(new URL(page.url()).searchParams.get('tag')).toBe('pair')
    expect(new URL(page.url()).hash).toBe('#chapter')
  })

  test(`${colorScheme}: the reading page stays inside a narrow pane`, async ({
    page,
    corpus,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 1000 })
    await page.emulateMedia({ colorScheme })
    await openPost(page, corpus, POSTS.reader, 'tag=pager')
    await expect
      .poll(() =>
        pane(page)
          .locator('img')
          .evaluateAll((images) =>
            images.every(
              (image) =>
                (image as HTMLImageElement).complete &&
                (image as HTMLImageElement).naturalWidth > 0,
            ),
          ),
      )
      .toBe(true)
    expect(await pane(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const links = pane(page).getByRole('navigation', { name: 'Post navigation' }).getByRole('link')
    const bounds = await links.evaluateAll((elements) =>
      elements.map((element) => ({
        x: element.getBoundingClientRect().x,
        y: element.getBoundingClientRect().y,
      })),
    )
    expect(bounds).toHaveLength(2)
    const previousBounds = requireFixture(bounds[0])
    const nextBounds = requireFixture(bounds[1])
    expect(Math.abs(previousBounds.x - nextBounds.x)).toBeLessThan(1)
    expect(nextBounds.y).toBeGreaterThan(previousBounds.y)
    await info.attach(`reader-mobile-${colorScheme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('header tags change only the selected tag and preserve the open post', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader, 'q=cafe&order=oldest')
  await pane(page).getByRole('button', { name: '#pager', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('tag')).toBe('pager')
  expect(new URL(page.url()).searchParams.get('q')).toBe('cafe')
  expect(new URL(page.url()).searchParams.get('order')).toBe('oldest')
  expect(new URL(page.url()).pathname).toBe(postPath(POSTS.reader))
  await expect(sidebar(page).locator('[data-post-id]')).toHaveCount(3)
  await expect(pane(page).getByRole('button', { name: '#pager', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await pane(page).getByRole('button', { name: '#pager', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.has('tag')).toBe(false)
  expect(new URL(page.url()).searchParams.get('q')).toBe('cafe')
})

for (const order of ['newest', 'oldest']) {
  for (const excluded of [false, true]) {
    test(`${order} pager uses tied IDs with current post ${excluded ? 'excluded' : 'included'}`, async ({
      page,
      corpus,
    }) => {
      const search = new URLSearchParams({
        tag: excluded ? 'pair' : 'pager',
        order,
        q: 'cafe',
      }).toString()
      const posts = await list(page, corpus, search)
      const expectedIds: string[] = [POSTS.before]
      if (!excluded) expectedIds.push(POSTS.reader)
      expectedIds.push(POSTS.after)
      if (order === 'newest') expectedIds.reverse()
      expect(posts.rows.map((post) => post.id)).toEqual(expectedIds)
      await openPost(page, corpus, POSTS.reader, search)
      const pager = pane(page).getByRole('navigation', { name: 'Post navigation' })
      const previous = requireFixture(posts.rows[0])
      const next = posts.rows.at(-1)!
      await expect(
        pager.getByRole('link', { name: `Previous: ${previous.title}` }),
      ).toHaveAttribute('href', new RegExp(`/p/${previous.id}\\?`))
      const nextLink = pager.getByRole('link', { name: `Next: ${next.title}` })
      const href = new URL((await nextLink.getAttribute('href'))!, corpus.origin)
      expect(href.searchParams.get('tag')).toBe(excluded ? 'pair' : 'pager')
      expect(href.searchParams.get('q')).toBe('cafe')
      expect(href.searchParams.get('order')).toBe(order === 'oldest' ? 'oldest' : null)
      await nextLink.click()
      await expect(pane(page).getByRole('heading', { level: 1 })).toHaveText(next.title)
      await expect(pane(page).getByRole('link', { name: /^Next:/ })).toHaveCount(0)
      await page.goBack()
      await expect(pane(page).getByRole('heading', { level: 1 })).toHaveText('Complete saved post')
    })
  }
}

test('typing after an empty search never flashes the selected post', async ({ page, corpus }) => {
  await openPost(page, corpus, POSTS.reader)
  const search = sidebar(page).getByRole('textbox', { name: 'Search posts' })
  const empty = pane(page).getByRole('heading', { name: /^No posts match/, level: 2 })
  await search.fill('absent98765')
  await expect(empty).toHaveText('No posts match “absent98765”')
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**${API_PATH}/posts?*`, async (route) => {
    await gate
    await route.continue()
  })
  try {
    await search.fill('absent987654')
    await expect(sidebar(page).getByLabel('Updating posts')).toBeVisible()
    await expect(search).toBeFocused()
    await expect(empty).toHaveText('No posts match “absent98765”')
    await expect(pane(page).locator('[data-reader-content]')).toBeHidden()
  } finally {
    release()
  }
  await expect(empty).toHaveText('No posts match “absent987654”')
  await search.fill('')
  await expect(pane(page).locator('[data-reader-content]')).toBeVisible()
  await expect(search).toBeFocused()
})

test('new filters disable stale pager links until their real response arrives', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader, 'tag=pager')
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**${API_PATH}/posts?*`, async (route) => {
    if (new URL(route.request().url()).searchParams.getAll('tag').includes('reading')) await gate
    await route.continue()
  })
  try {
    await pane(page).getByRole('button', { name: '#reading', exact: true }).click()
    await expect(pane(page).getByRole('status')).toHaveText('Updating post navigation...')
    await expect(sidebar(page).locator('[data-post-list]')).toHaveCSS('opacity', '1')
    await expect(pane(page).locator('nav[inert] a[href]')).toHaveCount(0)
    await expect(pane(page).getByRole('navigation', { name: 'Post navigation' })).toHaveCount(0)
  } finally {
    release()
  }
  expect(new URL(page.url()).searchParams.getAll('tag')).toEqual(['pager', 'reading'])
  const filtered = await list(page, corpus, 'tag=pager&tag=reading')
  await expect(sidebar(page).locator('[data-post-id]')).toHaveCount(filtered.total)
  await expect(pane(page).getByRole('status')).toHaveCount(0)
})

test('body search walks two hits, folds text correctly and preserves a playing element', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader, 'tag=reading&order=oldest')
  const audio = pane(page).locator('audio')
  await readyPlayer(audio)
  const handle = await audio.elementHandle()
  await audio.evaluate(async (media: HTMLMediaElement) => {
    media.muted = true
    media.currentTime = 2
    await media.play()
  })
  const search = sidebar(page).getByRole('textbox', { name: 'Search posts' })
  await search.fill('needle')
  await expect(pane(page).getByText('Match 1 of 2 in the text')).toBeVisible()
  await pane(page).getByRole('button', { name: 'Next match', exact: true }).click()
  await expect(pane(page).getByText('Match 2 of 2 in the text')).toBeVisible()
  await expect(pane(page).locator('mark[data-current]')).toHaveText('needle')
  const searches = [
    { query: 'cafe', matches: ['café'] },
    { query: 'елка', matches: ['ёлка'] },
    { query: 'йо', matches: ['йога'] },
    { query: 'ио', matches: [] },
    { query: 'removed', matches: [] },
    { query: 'retained', matches: [] },
    { query: 'заметки', matches: ['Заметки', 'Заметки'] },
  ]
  for (const { query, matches } of searches) {
    await search.fill(query)
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(query)
    await expect(pane(page).locator('.post-body mark')).toHaveText(matches)
    await expect(pane(page).locator('[data-page-generated] mark')).toHaveCount(0)
  }
  expect(
    await handle!.evaluate((element) => element === document.querySelector('.post-body audio')),
  ).toBe(true)
  expect(
    await audio.evaluate((media: HTMLMediaElement) => !media.paused && media.currentTime > 2),
  ).toBe(true)
  await pane(page).getByRole('button', { name: 'Clear search in this post' }).click()
  await expect(pane(page).getByRole('search', { name: 'Search in this post' })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('tag')).toBe('reading')
  expect(new URL(page.url()).searchParams.get('order')).toBe('oldest')
  await expect(pane(page).locator('.post-body mark')).toHaveCount(0)
  await audio.evaluate((media: HTMLMediaElement) => media.pause())
})

test('body images open full screen, follow authored order and restore opening focus', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader)
  const images = pane(page).locator('.post-body img')
  const sources = await images.evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLImageElement).src),
  )
  expect(sources).toHaveLength(3)
  const first = pane(page)
    .getByRole('button', { name: /^Open image:/ })
    .first()
  await first.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Post image viewer' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Open in default app' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /favorites/ })).toBeVisible()
  await expect(dialog.locator('time')).toHaveText('1 Nov 2026')
  await expect(dialog.locator('img')).toHaveAttribute('src', requireFixture(sources[0]))
  await expect(dialog.locator('img')).toHaveCSS('object-fit', 'contain')
  await expect
    .poll(() => dialog.locator('img').evaluate((photo) => photo.clientWidth))
    .toBeGreaterThan(1200)
  await page.keyboard.press('ArrowRight')
  await expect(dialog.locator('img')).toHaveAttribute('src', requireFixture(sources[1]))
  await dialog.getByRole('button', { name: 'Next image' }).click()
  await expect(dialog.locator('img')).toHaveAttribute('src', requireFixture(sources[2]))
  await expect(dialog.getByText(/Removed by the author/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Next image' })).toHaveCount(0)
  await page.keyboard.press('ArrowLeft')
  await expect(dialog.locator('img')).toHaveAttribute('src', requireFixture(sources[1]))
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(first).toBeFocused()
})

test('Escape closes a clicked photo when a shortcut intercepts keydown', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader)
  const photo = pane(page)
    .getByRole('button', { name: /^Open image:/ })
    .first()
  await page.evaluate(() => {
    window.addEventListener(
      'keydown',
      (event) => {
        event.preventDefault()
        event.stopImmediatePropagation()
      },
      { capture: true, once: true },
    )
  })
  await photo.click()
  const dialog = page.getByRole('dialog', { name: 'Post image viewer' })
  await dialog.locator('picture').click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(photo).toBeFocused()
})

test('Escape works with the pointer on the photo at open and after repeated clicks', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader)
  const trigger = pane(page)
    .getByRole('button', { name: /^Open image:/ })
    .first()
  const dialog = page.getByRole('dialog', { name: 'Post image viewer' })
  // Simulate an image shortcut that consumes Escape on a direct image press or hover.
  await page.evaluate(() => {
    let imagePressed = false
    window.addEventListener(
      'pointerdown',
      (event) => {
        imagePressed = event.target instanceof HTMLImageElement
      },
      true,
    )
    for (const type of ['keydown', 'keyup'] as const) {
      window.addEventListener(
        type,
        (event) => {
          if (
            event.key === 'Escape' &&
            (imagePressed || document.querySelector('[role=dialog] img:hover'))
          )
            event.stopImmediatePropagation()
        },
        true,
      )
    }
  })
  await trigger.click()
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await dialog.getByRole('button', { name: 'Close image viewer' }).focus()
  const surface = dialog.locator('picture')
  await surface.click()
  await expect(dialog).toBeFocused()
  await surface.dblclick()
  await surface.click({ position: { x: 3, y: 30 } })
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})

test('Escape closes a photo even when a preview shortcut takes both key events', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader)
  const trigger = pane(page)
    .getByRole('button', { name: /^Open image:/ })
    .first()
  // A hover preview can keep its shortcut while the photo's menu has focus.
  await page.evaluate(() => {
    for (const type of ['keydown', 'keyup'] as const) {
      window.addEventListener(
        type,
        (event) => {
          if (event.key !== 'Escape' || !document.querySelector('[role=dialog] picture img')) return
          event.preventDefault()
          event.stopImmediatePropagation()
        },
        true,
      )
    }
  })
  const dialog = page.getByRole('dialog', { name: 'Post image viewer' })
  const photo = dialog.locator('picture')
  for (const action of ['hover', 'click'] as const) {
    await trigger.click()
    await photo[action]()
    await expect(dialog.locator('picture:hover img')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
  }

  await trigger.click()
  await photo.hover()
  const more = dialog.getByRole('button', { name: /^More for / })
  await more.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.down('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(more).toBeFocused()
  await page.keyboard.up('Escape')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})

test('the native image context menu remains available in a post and over its enlarged photo', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader)
  await page.evaluate(() => {
    window.addEventListener(
      'contextmenu',
      (event) => {
        event.preventDefault()
        if (event.target instanceof HTMLImageElement) event.target.dataset.menu = 'image'
      },
      true,
    )
  })
  const trigger = pane(page)
    .getByRole('button', { name: /^Open image:/ })
    .first()
  await trigger.click({ button: 'right' })
  await expect(trigger.locator('img')).toHaveAttribute('data-menu', 'image')
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Post image viewer' })
  const surface = dialog.locator('picture')
  await surface.click({ button: 'right' })
  await expect(dialog.locator('img')).toHaveAttribute('data-menu', 'image')
  await surface.click({ modifiers: ['Control'] })
  await expect(dialog.locator('img')).toHaveCSS('pointer-events', 'none')
  await surface.click()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('Escape returns to the clicked photo after dismissing its file menu', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.reader)
  const photo = pane(page)
    .getByRole('button', { name: /^Open image:/ })
    .first()
  await photo.scrollIntoViewIfNeeded()
  const top = await pane(page).evaluate((element) => element.scrollTop)
  await photo.click()
  const dialog = page.getByRole('dialog', { name: 'Post image viewer' })
  const more = dialog.getByRole('button', { name: /^More for / })
  await more.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(more).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(photo).toBeFocused()
  expect(await pane(page).evaluate((element) => element.scrollTop)).toBe(top)
})

test('locked retained content remains readable and playable while never-saved content has a locked card', async ({
  page,
  corpus,
}) => {
  await openPost(page, corpus, POSTS.retained)
  await expect(pane(page)).toContainText('Previously saved content remains available below.')
  await expect(pane(page).locator('.post-body')).toContainText('A complete reading page')
  await expect(pane(page).getByRole('button', { name: /favorites/ })).toHaveCount(0)
  const video = pane(page).locator('video')
  await readyPlayer(video)
  await expect
    .poll(() => video.evaluate((media: HTMLMediaElement) => media.currentTime))
    .toBeCloseTo(5, 1)
  await video.evaluate(async (media: HTMLMediaElement) => {
    media.muted = true
    await media.play()
  })
  await expect
    .poll(() => video.evaluate((media: HTMLMediaElement) => media.currentTime))
    .toBeGreaterThan(5.1)
  await video.evaluate((media: HTMLMediaElement) => media.pause())
  await openPost(page, corpus, POSTS.locked)
  await expect(pane(page).getByRole('region', { name: 'Locked post' })).toBeVisible()
  await expect(pane(page)).toContainText('Subscription price: 300 ₽ / month')
  await expect(pane(page)).toContainText('Post price: 500 ₽')
  await expect(pane(page).locator('.post-body')).toHaveCount(0)
  await expect(pane(page).getByRole('button', { name: /favorites/ })).toHaveCount(0)
})

test('favorite success persists, refreshes filtered rows and counts, and failure rolls back', async ({
  page,
  corpus,
}) => {
  const initial = await author(page, corpus)
  const favoriteCount = `${initial.favorites + 1} ${initial.favorites === 0 ? 'favorite' : 'favorites'}`
  await openPost(page, corpus, POSTS.favorite, 'fav=1')
  await expect(sidebar(page).locator('[data-post-id]')).toHaveCount(0)
  await pane(page).getByRole('button', { name: 'Add to favorites' }).click()
  await expect(pane(page).getByRole('button', { name: 'Remove from favorites' })).toBeEnabled()
  await expect(sidebar(page).locator(`[data-post-id="${POSTS.favorite}"]`)).toBeVisible()
  await expect(sidebar(page)).toContainText(favoriteCount)
  expect((await author(page, corpus)).favorites).toBe(initial.favorites + 1)
  await page.reload()
  await expect(pane(page).getByRole('button', { name: 'Remove from favorites' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(pane(page).locator('.post-body')).toContainText('A complete reading page')
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**${API_PATH}/posts/${POSTS.favorite}/marks`, async (route) => {
    await gate
    await route.fulfill({
      status: 503,
      json: {
        error: { code: 'temporary_failure', message: 'Favorite update refused for the test.' },
      },
    })
  })
  try {
    await pane(page).getByRole('button', { name: 'Remove from favorites' }).click()
    await expect(pane(page).getByRole('button', { name: 'Add to favorites' })).toBeDisabled()
    await expect(sidebar(page).locator('[data-post-id]')).toHaveCount(0)
    await expect(sidebar(page)).not.toContainText(favoriteCount)
  } finally {
    release()
  }
  await expect(pane(page).getByRole('alert')).toHaveText('Favorite update refused for the test.')
  await expect(pane(page).getByRole('button', { name: 'Remove from favorites' })).toBeEnabled()
  await expect(sidebar(page).locator(`[data-post-id="${POSTS.favorite}"]`)).toBeVisible()
  await expect(sidebar(page)).toContainText(favoriteCount)
  expect((await detail(page, corpus, POSTS.favorite)).favorite).toBe(true)
  await page.unroute(`**${API_PATH}/posts/${POSTS.favorite}/marks`)
  await pane(page).getByRole('button', { name: 'Remove from favorites' }).click()
  await expect(pane(page).getByRole('button', { name: 'Add to favorites' })).toBeEnabled()
  await expect(sidebar(page).locator('[data-post-id]')).toHaveCount(0)
  expect((await author(page, corpus)).favorites).toBe(initial.favorites)
})
