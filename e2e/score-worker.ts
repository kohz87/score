import { expect, type Page } from '@playwright/test'
import { composerOf, makeDirectChat, messageWith } from './bold-chat-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'

// A Score agent that runs commands, on the fake server of Score's own agents (playwright.config.ts).
const web = { 'x-score-client': 'web' }

async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { headers: web, data })
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true)
}
/** A new agent, with a folder of its own unless `folder` is false. Resolves with its ID. */
export async function makeWorker(page: Page, folder = true): Promise<string> {
  await pair(page, 'score-agent')
  const id = `worker-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  await post(page, '/api/model-providers', {
    ...{ id: `${id}-models`, kind: 'openai-compatible', label: 'Made-up models' },
    ...{ baseUrl: 'http://127.0.0.1:9/v1', local: true, pricing: 'none' },
  })
  await post(page, '/api/score-agents', {
    ...{ id, name: `Worker ${id.slice(-4)}`, role: 'Runs commands' },
    style: { color: '#19C39A', shape: 'hexagon' },
    model: { providerId: `${id}-models`, model: 'fake-large' },
    ...(folder ? {} : { workspace: null }),
  })
  return id
}
/** The same, and its open chat. */
export async function openWorker(page: Page): Promise<string> {
  const id = await makeWorker(page)
  const chat = await makeDirectChat(page, id, 'First words')
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  return id
}
export async function send(page: Page, text: string) {
  await composerOf(page).fill(text)
  // The message is drawn before the server has it: a test that loads the page anew at once would cut it off.
  const sent = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/messages'),
  )
  // On a phone Enter makes a new line.
  await page.getByRole('button', { name: /^Send/ }).first().click()
  expect((await sent).ok()).toBe(true)
  // For a moment it can stand there twice: as sent, and as the server has it.
  await expect(messageWith(page, text).first()).toBeVisible()
}

/** The one security password of this server. Whichever spec comes first sets it, and nothing is changed after that. */
export const SCORE_PASSWORD = 'made-up-password-0003'
export async function setScorePassword(page: Page) {
  await withLock('score-password', async () => {
    const security = await page.request.get('/api/session/security', { headers: web })
    // Set again, even to the same words, it is a new password: another test's take-over at that moment would be refused.
    if (((await security.json()) as { passwordSet: boolean }).passwordSet) return
    const set = await page.request.put('/api/session/security/password', {
      headers: web,
      data: { password: SCORE_PASSWORD },
    })
    expect(set.ok(), await set.text()).toBe(true)
  })
}
