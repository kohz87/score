import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { change } from '../apps/web/src/bold/code/code-test-git.ts'
import { FEED_PATH, id40, sampleCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { checkCards, checkEdges, checkGaps, checkLists, checkRows } from './alignment-checks.ts'
import { exceptions } from './alignment-exceptions.ts'
import { installGeometry } from './alignment-geometry.ts'
import { serveCode } from './code-app.ts'
import { pair } from './pair.ts'
import { pressReady } from './press-ready.ts'
import { unreadable } from './themes-protection-helpers.ts'

// RT.U4-8: the Git and Review side of Code, in every state, on its lines. SCORE_CODE_OUT=<folder> keeps the pictures.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })
const out = process.env.SCORE_CODE_OUT
const PAGE = '/b/code/project%3Ascore'
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true })

async function start(page: Page, sample = sampleCode()) {
  await page.clock.setFixedTime('2026-12-23T08:00:00.000Z')
  await pair(page)
  const { tell } = await serveCode(page, sample.code)
  await page.goto(`${PAGE}?path=${encodeURIComponent(FEED_PATH)}`)
  await expect(page.getByRole('textbox', { name: `Text of ${FEED_PATH}` })).toBeVisible()
  return { ...sample, tell }
}
async function lines(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(installGeometry, exceptions)
  const found: string[] = []
  for (const check of [checkCards, checkLists, checkRows, checkGaps, checkEdges])
    found.push(...(await page.evaluate(check)))
  return found
}

for (const [width, height] of [
  [1440, 900],
  [1000, 800],
  [390, 844],
] as const)
  for (const scheme of ['light', 'dark'] as const)
    test(`Git and Review stand on their lines at ${width} px, ${scheme}`, async ({ page }) => {
      test.setTimeout(120_000)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      page.setDefaultTimeout(10_000)
      const { code, score, tell } = await start(page)
      // Under this there is no room for the side beside 480 px of text (RT.U4-13).
      const sheet = width < 1062
      const all: Record<string, string[]> = {}
      const look = async (name: string) => {
        await expect(page.locator('[aria-busy=true]')).toHaveCount(0)
        const found = await lines(page)
        const { scrollWidth, scrollHeight } = await page.evaluate(() => document.documentElement)
        if (scrollWidth > width || scrollHeight > height) found.push(`${scrollWidth} by ${scrollHeight} px large`) // prettier-ignore
        // Nothing is cut off inside a box of the side or of a question.
        found.push(
          ...(await page.evaluate(() =>
            [...document.querySelectorAll('.code-side-in, .code-ask, .code-ask-row')]
              .filter((one) => one.scrollWidth > one.clientWidth + 1)
              .map((one) => `${one.className} is wider than its place`),
          )),
        )
        if (found.length) all[name] = found
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) })
      }
      const side = async () => {
        if (sheet) await button(page, 'Agent · Git').click()
        await expect(page.getByRole('textbox', { name: 'Commit message' })).toBeVisible()
      }
      const again = () => tell('code.folder.changed', { folder: 'project:score' })

      await side()
      await look('git')
      // No button is squeezed into a tall one.
      for (const name of ['Commit staged', 'Ask builder to write the message'])
        expect((await button(page, name).boundingBox())!.height).toBeLessThanOrEqual(44)
      score.git!.changes = [
        change(FEED_PATH, { staged: true }),
        change('docs/upgrade-2.4.md', { staged: true, unstaged: false }),
        change('apps/server/src/rooms/a-name-that-is-much-longer-than-the-column.test.ts', { kind: 'added' }), // prettier-ignore
        change('deploy/server.pem', { kind: 'added' }),
        change('old.md', { kind: 'removed' }),
      ]
      Object.assign(score.git!, { ahead: 1, behind: 2, hooks: true })
      await again()
      await expect(page.getByText('old.md')).toBeVisible()
      await look('git-many')
      await page.getByRole('checkbox', { name: 'Stage deploy/server.pem' }).click()
      await expect(page.getByRole('dialog', { name: 'This file may hold a key' })).toBeVisible()
      await expect(button(page, 'Don’t stage it')).toBeFocused()
      await look('key-question')
      await button(page, 'Don’t stage it').click()
      await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'New branch…' })
      await look('new-branch')
      await page.keyboard.press('Escape')
      if (sheet && !(await button(page, 'Push').isVisible())) await side()
      await page
        .getByRole('textbox', { name: 'Commit message' })
        .fill('Sort by time, then by number')
      score.git!.changes[1]!.entry = 'another'
      // Under the pointer the words stay readable.
      await button(page, 'Commit staged').hover()
      expect(await unreadable(button(page, 'Commit staged'))).toEqual([])
      await button(page, 'Commit staged').click()
      // It is where the person looks, however far down the button stands.
      await expect(page.getByText(/changed since you looked/)).toBeInViewport()
      await look('git-conflict')

      await button(page, 'Push').click()
      const dialog = page.getByRole('dialog', { name: 'Push needs your approval' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Refuse' })).toBeFocused()
      await look('ask-push')
      await button(page, 'Later').click()
      await expect(dialog).toHaveCount(0)
      await look('ask-row')
      await button(page, 'Look and answer').click()
      await pressReady(page)
      await dialog.getByRole('button', { name: /^Push \d/ }).click()
      await expect(
        page.locator('.code-ask-dialog').getByText('You said yes. Pushing…'),
      ).toBeVisible()
      Object.assign(code.asks.all[0]!, { result: { state: 'failed', text: 'The remote said no: this branch is protected.' } }) // prettier-ignore
      await tell('code.ask.updated', { folder: 'project:score', id: 'ask-1' })
      await expect(
        page.locator('.code-ask-dialog').getByText(/this branch is protected/),
      ).toBeVisible()
      await look('ask-end')
      await button(page, 'Close').last().click()

      if (sheet && !(await button(page, 'Push').isVisible())) await side()
      await page.getByRole('button', { name: new RegExp(`^${FEED_PATH}`) }).click()
      await expect(page.getByRole('region', { name: `Changes of ${FEED_PATH}` })).toBeVisible()
      await look('diff')
      await side()
      await button(page, 'Review').click()
      await expect(button(page, 'Ask reviewer')).toBeVisible()
      await look('review')
      await button(page, 'Ask reviewer').click()
      await expect(page.getByText(/hasn’t begun/)).toBeVisible()
      Object.assign(score.reviews[0]!, { state: 'answered', commitId: id40('1b7e0aa') })
      await again()
      await page.reload()
      await side().catch(() => undefined)
      if (!(await page.getByText(/commits ago/).isVisible())) await button(page, 'Review').click()
      await expect(page.getByText(/2 commits ago/)).toBeVisible()
      await look('review-findings')

      code.asks.open(score, 'command', { command: 'rm -rf dist', reasons: ['It deletes files.'] })
      // Only what this test asks: requests that other tests left on the shared server have cards of their own.
      await page.route(/\/api\/(approvals|questions)(\?|$)/, (route) =>
        route.fulfill({ json: { asOfSeq: 0, items: [], nextCursor: null } }),
      )
      await page.goto('/b/needs-you')
      await expect(page.getByText('You started it from Code.')).toBeVisible()
      await look('needs-you')
      expect(all).toEqual({})
    })
