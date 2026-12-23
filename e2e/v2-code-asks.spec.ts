import { expect, test, type Browser, type Page } from '@playwright/test'
import { join } from 'node:path'
import { sampleCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { serveCode } from './code-app.ts'
import { pair } from './pair.ts'

// RT.U4-9: the whole path of the prototype in the server as it runs, with the sample: from a file to a push that a person said
// yes to, and what an agent changed undone from its chat. SCORE_CODE_OUT=<folder> keeps the pictures.

test.describe.configure({ mode: 'serial' })
test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })
const out = process.env.SCORE_CODE_OUT
const FEED = 'apps/server/src/rooms/feed.ts'
const PROJECT = '/b/code/project%3Asample-score'

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true })
const text = (page: Page, path = FEED) => page.getByRole('textbox', { name: `Text of ${path}` })
const card = (page: Page) => page.locator('.code-ask')
const bell = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Needs you/ })
const picture = async (page: Page, name: string) => {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) })
}
/** The number the bell says; 0 without one. */
const waiting = async (page: Page) =>
  Number(/(\d+)/.exec((await bell(page).getAttribute('aria-label')) ?? '')?.[1] ?? 0)
/** Once everything that waits was read. */
async function counted(page: Page): Promise<number> {
  let last = -1
  await expect(async () => {
    const before = last
    last = await waiting(page)
    expect(last).toBe(before)
    expect(last).toBeGreaterThan(0)
  }).toPass({ intervals: [500] })
  return last
}
async function window(browser: Browser, address: string, scheme: 'dark' | 'light' = 'dark') {
  const context = await browser.newContext({ colorScheme: scheme, baseURL: test.info().project.use.baseURL! }) // prettier-ignore
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await pair(page, 'samples')
  await page.goto(address)
  return page
}
const fresh = (page: Page) => expect(page.locator('[aria-busy=true]')).toHaveCount(0)
/** A new card takes no answer for a moment. */
const settled = (page: Page) => page.waitForTimeout(700)

test('open, edit, a conflict with builder, comment and answer, commit, review, push', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const page = await window(browser, '/b')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('button', { name: 'Code', exact: true }).click()
  await expect(page).toHaveURL(/\/b\/code/)
  await page.goto(`${PROJECT}?path=${encodeURIComponent(FEED)}`)
  await expect(text(page)).toContainText('a.seq - b.seq')
  await expect(page.getByText('1 commit to push')).toBeVisible()
  await picture(page, 'path-1-file')

  // builder answers a comment with a change to the file, while the person writes in it.
  await page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^6$/ }).click()
  await page.getByRole('textbox', { name: 'Comment on line 6' }).fill('Why this order?')
  await button(page, 'Add comment').click()
  await expect(page.getByText('Sent to builder')).toBeVisible()
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('// mine\n')
  await expect(page.getByText('builder changed this file since you opened it.')).toBeVisible({ timeout: 20_000 }) // prettier-ignore
  await expect(text(page)).toContainText('// mine')
  await picture(page, 'path-2-conflict')
  await button(page, 'Compare').click()
  await button(page, 'Take theirs').click()
  await expect(text(page)).toContainText('inOrder')
  await expect(page.getByText(/I moved the order into a function of its own/)).toBeVisible({ timeout: 30_000 }) // prettier-ignore
  await picture(page, 'path-3-answer')

  await page.getByRole('checkbox', { name: `Stage ${FEED}` }).click()
  await expect(page.getByRole('checkbox', { name: `Stage ${FEED}` })).toBeChecked()
  await page
    .getByRole('textbox', { name: 'Commit message' })
    .fill('Say why the feed has this order')
  await button(page, 'Commit staged').click()
  const naming = page.getByRole('dialog', { name: 'Whose name stands on your commits?' })
  // The first commit asks; a second run on this server knows the name.
  await expect(naming.or(page.getByText('2 commits to push'))).toBeVisible()
  if (await naming.isVisible()) {
    await naming.getByLabel('Name').fill('Ana Lee')
    await naming.getByLabel('E-mail address').fill('ana@example.com')
    await picture(page, 'path-4-name')
    await naming.getByRole('button', { name: 'Save and commit' }).click()
  }
  await expect(page.getByText('2 commits to push')).toBeVisible()

  await button(page, 'Review').click()
  await button(page, 'Ask reviewer').click()
  const review = page.locator('.code-review').first()
  await expect(review.getByText('reviewed', { exact: false })).toBeVisible({ timeout: 30_000 })
  // What it found stands under it; the other line it names isn’t on this branch.
  await expect(review.getByRole('list', { name: 'Findings' }).getByRole('listitem')).toHaveCount(1)
  await picture(page, 'path-5-review')
  await page.getByRole('tab', { name: 'Git' }).or(button(page, 'Git')).first().click()

  await button(page, 'Push').click()
  await expect(card(page)).toContainText('Say why the feed has this order')
  await expect(card(page)).toContainText('A push to this address is new for this folder.')
  await settled(page)
  await picture(page, 'path-6-push')
  await card(page).getByRole('button', { name: 'Push 2 commits' }).click()
  await expect(page.getByText('Nothing to push that Git knows of')).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  await fresh(page)
  await picture(page, 'path-7-pushed')

  // The same folder by its other name.
  await page.goto('/b/code/agent%3Abuilder')
  await expect(page.getByText('Nothing to push that Git knows of')).toBeVisible()
  await page.context().close()
})

test('from the chat: what builder changed, undone, brought back, and left alone once it changed', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  const page = await window(browser, PROJECT)
  await page.goto('/b?with=builder')
  const change = page.getByRole('region', { name: 'Changed files' }).last()
  await expect(change.getByText('Changed 1 file')).toBeVisible()
  await change.scrollIntoViewIfNeeded()
  await picture(page, 'chat-1-changed')
  const read = async () =>
    (await page.request.get(`/api/code/folders/agent%3Abuilder/file?path=${encodeURIComponent(FEED)}`)).text() // prettier-ignore
  const left = await read()
  await button(page, 'Undo these changes').last().click()
  await expect(change.getByText('Changes undone')).toBeVisible()
  expect(await read()).not.toBe(left)
  await picture(page, 'chat-2-undone')
  await change.getByRole('button', { name: 'Redo' }).click()
  await expect(change.getByText('Changed 1 file')).toBeVisible()
  expect(await read()).toBe(left)

  await change.getByRole('link', { name: 'Open in Code' }).click()
  await expect(text(page)).toContainText('inOrder')
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('// mine\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('tab', { name: 'feed.ts', exact: true })).toBeVisible()
  await page.goto('/b?with=builder')
  await expect(change.getByText('Changed since. Look in Code.')).toBeVisible()
  await expect(change.getByRole('button')).toHaveCount(0)
  await picture(page, 'chat-3-since')
  expect(await read()).toContain('// mine')
  await page.context().close()
})

test('two windows: an ask is answered under the bell once, and is gone in both; another is refused', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  const [one, two] = [await window(browser, PROJECT), await window(browser, '/b')]
  // Nothing is left to push after the first test, so the asks are of pulling and of a command.
  await expect(button(one, 'Pull')).toBeVisible()
  const before = await counted(two)
  await button(one, 'Pull').click()
  await expect(card(one)).toBeVisible()
  await expect(one.getByText('It also waits under the bell, for 10 minutes.')).toBeVisible()
  await expect.poll(() => waiting(two)).toBe(before + 1)
  await bell(two).click()
  await expect(card(two)).toHaveCount(1)
  await settled(two)
  await picture(two, 'bell-1-ask')
  await card(two).getByRole('button', { name: 'Pull', exact: false }).click()
  await expect.poll(() => waiting(two)).toBe(before)
  await expect(card(one).getByRole('button', { name: 'Refuse' })).toHaveCount(0)
  await expect.poll(() => waiting(one)).toBe(before)

  await one.goto(PROJECT)
  const field = one.getByRole('textbox', { name: 'Command' })
  await field.fill('rm -rf dist')
  await field.press('Enter')
  await expect(card(one)).toBeVisible()
  await expect.poll(() => waiting(two)).toBe(before + 1)
  await settled(two)
  await two.locator('.code-ask').getByRole('button', { name: 'Refuse' }).click()
  await expect(one.getByText('You said no, so it didn’t run.').first()).toBeVisible()
  await expect.poll(() => waiting(one)).toBe(before)
  await expect.poll(() => waiting(two)).toBe(before)
  for (const page of [one, two]) await page.context().close()
})

test('an ask whose time is over takes no answer, and leaves the bell', async ({ page }) => {
  await pair(page, 'samples')
  const { code, score } = sampleCode()
  const { tell } = await serveCode(page, code)
  const ask = code.asks.open(score, 'command', { command: 'rm -rf dist', reasons: ['It deletes files.'] }) // prettier-ignore
  await page.goto('/b/needs-you')
  await expect(card(page).getByRole('button', { name: 'Refuse' })).toBeVisible()
  const before = await counted(page)
  ask.state = 'expired'
  await tell('code.ask.updated', { folder: 'project:score', id: ask.id })
  await expect(card(page).getByRole('button', { name: 'Refuse' })).toHaveCount(0)
  await expect.poll(() => waiting(page)).toBe(before - 1)
  expect(code.calls.filter(({ what }) => what.endsWith('/answer'))).toEqual([])
})

for (const [width, height] of [
  [1920, 1080],
  [1440, 900],
  [1180, 800],
  [390, 844],
] as const)
  for (const scheme of ['dark', 'light'] as const)
    test(`the sample at ${width} px, ${scheme}: Code, the chat’s card, the bell, Settings`, async ({
      browser,
    }) => {
      test.setTimeout(60_000)
      const page = await window(browser, '/b', scheme)
      await page.setViewportSize({ width, height })
      const look = async (name: string) => {
        await fresh(page)
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width) // prettier-ignore
        await picture(page, `${name}-${width}-${scheme}`)
      }
      await page.goto(`${PROJECT}?path=${encodeURIComponent(FEED)}`)
      await expect(text(page)).toBeVisible()
      await look('project')
      await page.goto('/b/code/agent%3Areviewer')
      await expect(page.locator('.code-page')).toBeVisible()
      await look('agent')
      await page.goto('/b?with=builder')
      const change = page.getByRole('region', { name: 'Changed files' }).last()
      await expect(change).toBeVisible()
      await change.scrollIntoViewIfNeeded()
      const [inside, outside] = [await change.boundingBox(), page.viewportSize()!]
      expect(inside!.x).toBeGreaterThanOrEqual(0)
      expect(inside!.x + inside!.width).toBeLessThanOrEqual(outside.width)
      await look('chat')
      await page.goto('/b/settings/workspaces')
      await expect(page.getByText('Ana Lee · ana@example.com')).toBeVisible()
      await page.getByRole('region', { name: 'Commits in Code' }).scrollIntoViewIfNeeded()
      await look('settings')
      await page.context().close()
    })
