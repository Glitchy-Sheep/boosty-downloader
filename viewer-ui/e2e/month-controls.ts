import { expect, type Locator, type Page } from '@playwright/test'

export function pinnedMonth(panel: Locator): Locator {
  return panel.locator('[data-month][data-pinned="true"] button')
}

export async function monthChoices(page: Page, panel: Locator): Promise<Locator> {
  const button = pinnedMonth(panel)
  await button.click()
  const choices = page.getByRole('menu', { name: 'Jump to month', exact: true })
  await expect(choices).toBeVisible()
  return choices
}
