import { expect, type Page } from '@playwright/test'

type Kind = 'Videos' | 'Photos' | 'Audio' | 'Files' | 'All media'
type Status = 'Unseen' | 'Favorites' | 'Any status' | 'Locked' | 'Not fully downloaded'

async function openChoices(page: Page, group: 'Media type' | 'Status' | 'Tags') {
  const trigger = page
    .locator('.author-pane[data-shown]:not([inert]), [role=dialog]#author-post-sidebar')
    .getByRole('button', { name: group, exact: true })
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  const choices = page.getByRole('group', { name: group, exact: true })
  await expect(choices).toBeVisible()
  return choices
}

export async function chooseStatus(page: Page, name: Status) {
  const choices = await openChoices(page, 'Status')
  await choices.getByRole('button', { name, exact: true }).click()
  await expect(choices).toBeHidden()
}

export async function toggleKind(page: Page, name: Kind) {
  const choices = await openChoices(page, 'Media type')
  await choices.getByRole('button', { name, exact: true }).click()
  if (name !== 'All media') await page.keyboard.press('Escape')
  await expect(choices).toBeHidden()
}

async function chooseOnly(page: Page, group: 'Media type' | 'Tags', name: string, all: string) {
  const choices = await openChoices(page, group)
  const button = (label: string) => choices.getByRole('button', { name: label, exact: true })
  if (name === all) {
    await button(all).click()
  } else {
    const active = choices.getByRole('button', { pressed: true })
    if (
      (await active.count()) > 1 ||
      ((await button(all).getAttribute('aria-pressed')) === 'false' &&
        (await button(name).getAttribute('aria-pressed')) === 'false')
    ) {
      await button(all).click()
      await openChoices(page, group)
    }
    if ((await button(name).getAttribute('aria-pressed')) !== 'true') await button(name).click()
    await page.keyboard.press('Escape')
  }
  await expect(choices).toBeHidden()
}

export async function chooseKind(page: Page, name: Kind) {
  await chooseOnly(page, 'Media type', name, 'All media')
}

export async function chooseTag(page: Page, name: string) {
  await chooseOnly(page, 'Tags', name, 'All tags')
}

export async function chooseOrder(page: Page, name: 'Oldest first' | 'Newest first') {
  await page
    .locator('.author-pane[data-shown]:not([inert]), [role=dialog]#author-post-sidebar')
    .getByRole('combobox', { name: 'Sort order' })
    .selectOption({ label: name })
}
