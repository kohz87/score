import { existsSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { composerOf, makeDirectChat, postToChat, streamOf } from './bold-chat-helpers.ts'
import { makeWorker } from './score-worker.ts'

// A chat whose agent answers with drawings (score-drawn.spec.ts, score-drawn-walls.spec.ts).

export const name = (text: string) => ({ name: text, exact: true })

/** Opens a chat and answers what makes its agent say a text. */
export async function openChat(page: Page, files: Record<string, string> = {}) {
  const id = await makeWorker(page)
  const headers = { 'x-score-client': 'web' }
  for (const [path, content] of Object.entries(files)) {
    const made = await page.request.put(`/api/agents/${id}/workspace/file?path=${path}`, { headers, data: { content, etag: null } }) // prettier-ignore
    expect(made.ok(), await made.text()).toBe(true)
  }
  const chat = await makeDirectChat(page, id, 'Drawings')
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  return (text: string) =>
    postToChat(page, chat.roomId, chat.id, `Please draw [fake:echo]\n${text}`)
}
/** The agent's message, not the one that asks with the same words. */
export const reply = (page: Page) => streamOf(page).locator('.bold-message', { has: page.locator('.chat-drawn') }).last() // prettier-ignore
export const drawn = (page: Page, n: number) => reply(page).locator('.chat-drawn').nth(n)
export const inside = (one: Locator) =>
  one.locator('iframe').contentFrame().locator('iframe').contentFrame()
/** Where everything of the reply stands in it, and how high it is. */
export const places = (page: Page) =>
  reply(page)
    .locator('.chat-md')
    .last()
    .evaluate((all) => {
      const from = all.getBoundingClientRect().y
      return [...all.children].map((one) => {
        const { y, height } = one.getBoundingClientRect()
        return [one.tagName, Math.round(y - from), Math.round(height)]
      })
    })

/** The picture in the closed frame that paints an SVG. */
export const painted = (one: Locator) => one.locator('iframe').contentFrame().locator('img')

/** In the browser of the other specs, and in the Chrome that people have, where it is installed. */
export const inBrowsers = (title: string, run: (page: Page) => Promise<void>) => {
  for (const channel of ['chromium', 'chrome'])
    test(`${title} (${channel})`, async ({ playwright, contextOptions }) => {
      test.skip(channel === 'chrome' && !existsSync('/opt/google/chrome/chrome'), 'no Chrome here')
      test.setTimeout(240_000)
      const browser = await playwright.chromium.launch({ channel })
      const context = await browser.newContext({
        ...contextOptions,
        viewport: { width: 1440, height: 900 },
      })
      await run(await context.newPage())
      await browser.close()
    })
}
