import { expect, type Locator, type Page } from '@playwright/test'
import { makeRoom } from './rooms.ts'

// Shared by the coding-agent specs: the fake CLI answers turns from hand-made fixtures, and no model is called.

export async function api(page: Page, path: string, body: object): Promise<unknown> {
  return page.evaluate(
    async ([url, payload]) => {
      const response = await fetch(url as string, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Score-Client': 'web' },
        body: JSON.stringify(payload),
      })
      return response.json()
    },
    [`/api/${path}`, body],
  )
}

/**
 * Makes a room of the test's own (specs run in parallel against one server, and the team room is shared), opens it and
 * returns it. `agents` are in it: a coding agent answers an @mention there, with its tool cards.
 */
export async function openRoom(page: Page, tag: string, ...agents: string[]): Promise<Locator> {
  const room = await makeRoom(page, tag, ['lead', ...agents])
  await page.goto(`/b?room=${encodeURIComponent(room.id)}`)
  const main = page.locator('main')
  await expect(main.getByRole('combobox', { name: /^Message/ })).toBeVisible({ timeout: 20_000 })
  return main
}

export async function say(room: Locator, text: string): Promise<void> {
  const composer = room.getByRole('combobox', { name: /^Message/ })
  await composer.fill(text)
  await composer.press('Enter')
}

/** The messages one agent wrote, newest last. */
export function from(room: Locator, id: string): Locator {
  return room.getByRole('article', { name: new RegExp(`^Message from ${id}`) })
}

/**
 * What opens the Remove panel on an agent's page: "Remove {name}" at the end of the row of sections, and on a phone,
 * where that stood past the right edge, the ⋯ menu of the head (U1-32h). Focus comes back to it when the panel closes.
 */
export function removeOpener(page: Page, id: string): Locator {
  return page.viewportSize()!.width > 860
    ? page
        .getByRole('navigation', { name: 'Sections' })
        .getByRole('button', { name: `Remove ${id}` })
    : page.getByRole('button', { name: 'More actions', exact: true })
}

/** Opens the Remove panel of the agent whose page is open, as a person does at this width, and returns the panel. */
export async function openRemovePanel(page: Page, id: string): Promise<Locator> {
  await removeOpener(page, id).click()
  if (page.viewportSize()!.width <= 860)
    await page.getByRole('menuitem', { name: `Remove ${id}` }).click()
  return page.getByRole('group', { name: `Remove ${id}` })
}

/** Removes a coding agent through "Remove {name}" on its page (a coding agent only asks to confirm). */
export async function removeCodingAgent(page: Page, id: string, name = id): Promise<void> {
  // A test that failed before it made the agent has nothing to remove (and must show its own failure, not this one).
  const list = (await (await page.request.get('/api/agents')).json()) as {
    items: { id: string; lifecycle?: { state?: string } }[]
  }
  if (!list.items.some((agent) => agent.id === id && agent.lifecycle?.state !== 'removed')) return
  await page.goto(`/b/agents/${encodeURIComponent(id)}`)
  const panel = await openRemovePanel(page, name)
  await panel.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page).toHaveURL(/\/b\/agents$/)
}
