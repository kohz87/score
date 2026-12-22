import { expect, type Page } from '@playwright/test'

/** Where the chat list is hidden, the head's picker opens another chat; `name` is the option's start (`# Team room`). */
export async function pickChat(page: Page, name: string) {
  const picker = page.getByRole('combobox', { name: 'Chat', exact: true })
  const option = picker.locator('option').filter({ hasText: name })
  await expect(option).toHaveCount(1)
  await picker.selectOption((await option.getAttribute('value'))!)
}
