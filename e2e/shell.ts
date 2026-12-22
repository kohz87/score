import type { Page } from '@playwright/test'

// RT.U1-1: one way to reach the shell's controls at every width. The rail (desktop) and the tab bar (phone) both carry
// the name "Main", and only the one on screen is in the accessibility tree, so the role query finds the right one.

export function shellNav(page: Page) {
  return page.getByRole('navigation', { name: 'Main' })
}

// Presses an item in the bar or rail; on a phone an item the bar lacks is reached through More.
export async function goTo(page: Page, label: string) {
  await shellNav(page).waitFor()
  // Needs you carries its count in its name ("Needs you, 3 waiting"); the others are exact.
  const item = shellNav(page).getByRole('button', { name: label, exact: label !== 'Needs you' })
  if ((await item.count()) > 0) {
    await item.first().click()
    return
  }
  await shellNav(page).getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('dialog', { name: 'Go to' })
    .getByRole('button', { name: label, exact: true })
    .click()
}

// Opens Search: the rail's button on desktop, or the Search tile in More on a phone.
export async function openSearch(page: Page) {
  await shellNav(page).waitFor()
  const button = shellNav(page).getByRole('button', { name: 'Search', exact: true })
  if ((await button.count()) > 0) {
    await button.first().click()
    return
  }
  await shellNav(page).getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('dialog', { name: 'Go to' })
    .getByRole('button', { name: 'Search', exact: true })
    .click()
}
