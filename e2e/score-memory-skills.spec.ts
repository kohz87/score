import { expect, test, type Page } from '@playwright/test'
import {
  clickAction,
  composerOf,
  makeDirectChat,
  messageWith,
  streamOf,
} from './bold-chat-helpers.ts'
import { makeWorker, openWorker, send } from './score-worker.ts'

// RT.R4 in fake mode: a Score agent's chat is summed up and taken back, it keeps notes, and it loads a skill it was given.

const web = { 'x-score-client': 'web' }
const LONG = 'word '.repeat(1200)
const REPLY = 'No model was asked.'

/** Sends it and waits for the n-th plain reply of the made-up model. */
async function talk(page: Page, text: string, n: number) {
  await send(page, text)
  await expect(streamOf(page).getByText(REPLY)).toHaveCount(n, { timeout: 20_000 })
}

test('"Compact" sums a chat up, and a message from before it can still be edited', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await openWorker(page)
  for (const n of [1, 2, 3]) await talk(page, `Number ${n} ${LONG}`, n)
  await page.getByRole('button', { name: / context: / }).click()
  const meter = page.getByRole('dialog', { name: / context details$/ })
  await meter.getByRole('button', { name: 'Compact', exact: true }).click()
  await meter.getByRole('spinbutton', { name: 'Exchanges kept word for word' }).fill('1')
  await meter.getByRole('button', { name: 'Compact now' }).click()
  await expect(meter).toContainText('Compacted: ', { timeout: 20_000 })
  await page.keyboard.press('Escape')

  await clickAction(messageWith(page, 'Number 2').first(), 'Edit message from You')
  await composerOf(page).fill('Another second one')
  await page.getByRole('button', { name: 'Send correction', exact: true }).click()
  await expect(messageWith(page, 'Another second one')).toBeVisible({ timeout: 20_000 })
  await expect(messageWith(page, 'Number 3')).toHaveCount(0)
  await expect(streamOf(page).getByText(REPLY)).toHaveCount(2, { timeout: 20_000 })
})

test('a note told in one chat is known in the next, and is gone once the person forgets it, at 390px', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const id = await openWorker(page)
  await send(page, '[fake:remember The release is on Friday]')
  await expect(streamOf(page)).toContainText('Done:', { timeout: 15_000 })

  await page.goto(`/b/agents/${id}`)
  await page.getByRole('button', { name: 'Open memory' }).click()
  const card = page.locator('#agent-memory')
  await expect(card.locator('.listrow')).toHaveCount(1)
  await card.getByRole('textbox', { name: 'New memory' }).fill('Speaks plainly')
  await card.getByRole('button', { name: 'Add' }).click()
  await expect(card.locator('.listrow')).toHaveCount(2)
  await card.getByRole('button', { name: 'Forget: Speaks plainly' }).click()
  await card.getByRole('group', { name: 'Remove memory' }).getByRole('button', { name: 'Remove' }).click() // prettier-ignore
  await expect(card.locator('.listrow')).toHaveCount(1)
  const wide = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(await wide()).toBeLessThanOrEqual(0)

  const other = await makeDirectChat(page, id, 'Another chat')
  await page.goto(`/b?with=${id}&chat=${other.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, 'What do you know? [fake:recall]')
  await expect(streamOf(page)).toContainText('The release is on Friday', { timeout: 15_000 })
  await expect(streamOf(page)).not.toContainText('Speaks plainly')
})

test('a skill of the team is loaded only after it was turned on for the agent', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const id = await makeWorker(page)
  // Adding one from a folder has no screen before RT.R4-10.
  const name = `notes-${Date.now().toString(36)}`
  const text = `---\nname: ${name}\ndescription: Use it for release notes.\n---\nFirst read, then write.`
  const saved = await page.request.put(`/api/skills/${name}`, {
    headers: web,
    data: { files: [{ path: 'SKILL.md', text }] },
  })
  expect(saved.ok(), await saved.text()).toBe(true)
  await page.goto(`/b/agents/${id}`)
  await page.getByRole('button', { name: 'Manage skills' }).click()
  const skill = page.locator('#agent-skills').getByRole('button', { name: `Turn on ${name}` })
  await skill.click()
  await expect(
    page.locator('#agent-skills').getByRole('button', { name: `Turn off ${name}` }),
  ).toBeVisible()
  const chat = await makeDirectChat(page, id, 'With a skill')
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, `[fake:skill ${name}]`)
  await expect(streamOf(page)).toContainText('First read, then write.', { timeout: 15_000 })
})
