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

// Opens Search (RT.U1-16: it isn't on the rail): the button at the head of the chats, the Search tile in More on a phone, or
// Ctrl+K on a page that has neither.
export async function openSearch(page: Page) {
  await shellNav(page).waitFor()
  const more = shellNav(page).getByRole('button', { name: 'More' })
  if ((await more.count()) === 0) {
    const button = page.getByRole('button', { name: 'Search', exact: true })
    if (/\/b\/?$/.test(new URL(page.url()).pathname)) await button.first().click()
    else await page.keyboard.press('Control+k')
    return
  }
  await more.click()
  await page
    .getByRole('dialog', { name: 'Go to' })
    .getByRole('button', { name: 'Search', exact: true })
    .click()
}

// Chooses an item of the ⋯ menu of an agent's screen or page.
export async function chooseMore(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name }).click()
}
