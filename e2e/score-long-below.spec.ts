import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { say } from './coding-helpers.ts'

// Decision 277: what an agent writes after it read a message stands below that message. As the person did it: a one-to-one chat with a
// Claude Code agent with Long work on, a question while it works, and two more. The program is a made-up one
// (`[long:below]` in fixtures/coding/fake-long.mjs). The spec has a server of its own: on the shared one the program has a version
// that long work wasn't tried with, which its settings page is tested with.

const VIEWS = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
]
const PASSWORD = 'made-up-password-0004'
const AGENT = 'cc-opus'

let server: ChildProcess
let home: string
let origin: string
let link = ''

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })

test.beforeAll(async () => {
  test.setTimeout(120_000)
  home = mkdtempSync(join(tmpdir(), 'score-below-'))
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['e2e/score-agent-server.mjs'], {
    env: {
      ...process.env,
      ...{ SCORE_HOME: join(home, 'home'), CODEX_HOME: join(home, 'codex-home') },
      ...{ SCORE_MODE: 'fake', SCORE_SERVE_WEB: '1', SCORE_PORT: String(port) },
      ...{ SCORE_WEB_ORIGIN: origin, SCORE_PRINT_PAIR_LINK: '1' },
      SCORE_CODING_FAKE_CLI: resolve('apps/server/test/fixtures/coding/fake-cli.mjs'),
      SCORE_CODING_FAKE_VERSION: '2.1.358',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let out = ''
  server.stdout!.on('data', (chunk: Buffer) => {
    out += chunk.toString()
    link ||= /Pair this browser: (\S+)/.exec(out)?.[1] ?? ''
  })
  await expect.poll(() => link, { timeout: 90_000 }).toBeTruthy()
})
test.afterAll(async () => {
  const over = new Promise((done) => server.once('exit', done))
  server.kill('SIGTERM')
  await over
  rmSync(home, { recursive: true, force: true })
})

async function call<T>(page: Page, method: 'POST' | 'PUT', path: string, data: object): Promise<T> {
  const headers = { 'x-score-client': 'web', origin, 'idempotency-key': crypto.randomUUID() }
  const response = await page.request.fetch(`${origin}/api/${path}`, { method, headers, data })
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true)
  return (await response.json().catch(() => ({}))) as T
}

test('an answer stands below its question while the agent works, and after a reload', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const page = await browser.newPage({
    ...{ baseURL: origin, colorScheme: 'dark', reducedMotion: 'reduce', viewport: VIEWS[0]! },
    storageState: { cookies: [], origins: [] },
  })
  page.setDefaultTimeout(20_000)
  await page.goto(link)
  await expect(page.getByText('This browser is paired')).toBeVisible()
  await call(page, 'PUT', 'session/security/password', { password: PASSWORD })
  await call(page, 'POST', 'coding-agents', {
    ...{ id: AGENT, name: AGENT, runtime: 'claude-code', permission: 'workspace-write' },
    ...{ acknowledgeReads: true, style: { color: '#19C39A', shape: 'triangle' } },
  })
  const { rules } = await call<{ rules: { state: string; triedAt: string | null } }>(page, 'POST', `coding-agents/${AGENT}/long-work/try-rules`, {}) // prettier-ignore
  await call(page, 'PUT', `coding-agents/${AGENT}/long-work`, { on: true, password: PASSWORD, rules: { state: rules.state, triedAt: rules.triedAt } }) // prettier-ignore

  /** Every width and look, for the design check when asked for (SCORE_BELOW_SHOTS=<folder>). */
  const picture = async (what: string) => {
    const folder = process.env['SCORE_BELOW_SHOTS']
    for (const view of VIEWS) {
      await page.setViewportSize(view)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true) // prettier-ignore
      for (const colorScheme of folder ? (['light', 'dark'] as const) : []) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.screenshot({ path: join(folder!, `${what}-${view.width}-${colorScheme}.png`) })
      }
    }
    await page.setViewportSize(VIEWS[0]!)
  }
  const chat = page.locator('main')
  const messages = chat.getByRole('article', { name: /^Message from/ })
  /** Which message of the chat, from the top, has these words. */
  const place = async (words: string) =>
    (await messages.allInnerTexts()).findIndex((text) => text.includes(words))
  const inOrder = async (...words: string[]) => {
    const places = await Promise.all(words.map(place))
    expect(places, words.join(' · ')).toEqual(words.map((_, index) => index))
  }

  await page.goto(`/b?with=${AGENT}`)
  await say(chat, 'Please test the import, then build it. [long:below]')
  await expect(messages.filter({ hasText: 'I start with the tests' })).toBeVisible()
  await expect(chat.getByRole('button', { name: /^Stop/ }).first()).toBeVisible()
  await say(chat, 'Is the date in it by now?')
  await expect(messages.filter({ hasText: 'yes, that is in.' })).toBeVisible()
  await picture('working')
  const soFar = ['Please test the import', 'I start with the tests', 'Is the date in it by now?', 'yes, that is in.'] // prettier-ignore
  await inOrder(...soFar)
  // The live signs are in the newest part, and only there; the one above says quietly that it goes on.
  await expect(messages.nth(3).getByRole('button', { name: /^Stop/ })).toBeVisible()
  await expect(messages.getByRole('button', { name: /^Stop/ })).toHaveCount(1)
  await expect(messages.getByText('Goes on below.')).toHaveCount(1)
  await expect(messages.nth(1)).toContainText('Goes on below.')
  await page.reload()
  await expect(messages.filter({ hasText: 'yes, that is in.' })).toBeVisible()
  await inOrder(...soFar)

  await say(chat, 'When is it ready?')
  await say(chat, 'And the docs?')
  await expect(messages.filter({ hasText: 'after the build.' })).toBeVisible()
  await expect(messages.getByRole('button', { name: /^Stop/ })).toHaveCount(0)
  await picture('done')
  const all = [...soFar, 'When is it ready?', 'And the docs?', 'after the build.']
  // The answer names both questions, so each is looked for from the top.
  await inOrder(...all)
  await expect(messages).toHaveCount(all.length)
  await expect(messages.getByText('Goes on below.')).toHaveCount(2)
  await page.reload()
  await expect(messages).toHaveCount(all.length)
  await inOrder(...all)
  await page.close()
})
