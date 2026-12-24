import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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

const LONG = 'word '.repeat(1200)
const WORK = (id: string) => `Memory/${id}/About its work.md`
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
  await page.getByRole('textbox', { name: 'Your message' }).fill('Another second one')
  await page.getByRole('button', { name: 'Save and send' }).click()
  await expect(messageWith(page, 'Another second one')).toBeVisible({ timeout: 20_000 })
  await expect(messageWith(page, 'Number 3')).toHaveCount(0)
  await expect(streamOf(page).getByText(REPLY)).toHaveCount(2, { timeout: 20_000 })
})

test('a note told in one chat is known in the next with what the person adds, and is gone once they forget it, at 390px', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const id = await openWorker(page)
  await send(page, '[fake:remember The release is on Friday]')
  await expect(streamOf(page)).toContainText('Done:', { timeout: 15_000 })

  await page.goto(`/b/agents/${id}`)
  const card = page.locator('#agent-memory')
  await expect(card.getByRole('meter')).toBeVisible()
  await card.getByRole('link', { name: 'Open its note in Knowledge' }).click()
  await expect(page.getByLabel(`Contents of ${WORK(id)}`)).toContainText('The release is on Friday')
  const line = page.getByRole('textbox', { name: /^Something Worker .* should remember$/ })
  await line.fill('Speaks plainly')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText(/will remember that\./)).toBeVisible()
  await expect(page.getByLabel(`Contents of ${WORK(id)}`)).toContainText('Speaks plainly')
  const wide = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(await wide()).toBeLessThanOrEqual(0)

  const other = await makeDirectChat(page, id, 'Another chat')
  await page.goto(`/b?with=${id}&chat=${other.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, 'What do you know? [fake:recall]')
  await expect(streamOf(page)).toContainText('The release is on Friday', { timeout: 15_000 })
  await expect(streamOf(page)).toContainText('Speaks plainly')

  await page.goto(`/b/knowledge?note=${encodeURIComponent(WORK(id))}`)
  await page.getByRole('button', { name: 'Note actions' }).click()
  await page.getByRole('menuitem', { name: 'Forget this note…' }).click()
  await page.getByRole('button', { name: 'Forget it' }).click()
  await expect(page.getByText('Forgot About its work.').filter({ visible: true })).toBeVisible()
  const last = await makeDirectChat(page, id, 'A third chat')
  await page.goto(`/b?with=${id}&chat=${last.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, 'What do you know? [fake:recall]')
  await expect(streamOf(page)).toContainText('I have no notes.', { timeout: 15_000 })
})

test('a skill added from a folder is loaded only after it was turned on for the agent', async ({
  page,
}, info) => {
  test.setTimeout(120_000)
  const id = await makeWorker(page)
  const name = `notes-${Date.now().toString(36)}`
  const text = `---\nname: ${name}\ndescription: Use it for release notes.\n---\nFirst read, then write.`
  const folder = join(info.outputPath(), name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), text)
  writeFileSync(join(folder, 'logo.bin'), Buffer.from([0xff, 0xfe, 0x00]))
  await page.goto('/b/settings/tools')
  await expect(page.getByRole('button', { name: 'Add a folder' })).toBeEnabled()
  await page.getByLabel('Folder of a skill').setInputFiles(folder)
  const preview = page.getByRole('group', { name: `Add the skill ${name}` })
  await expect(preview).toContainText('Use it for release notes.')
  await expect(preview).toContainText('logo.bin · left out: not text')
  await preview.getByRole('button', { name: 'Add it' }).click()
  await expect(page.getByRole('article', { name })).toContainText('No agent yet')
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
