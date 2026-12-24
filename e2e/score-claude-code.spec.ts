import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { expectJoined } from './add-agent-helpers.ts'
import { api, from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// Claude Code (RT.CC-1) and Antigravity (RT.CC-2), there like Codex (RT.CC-6), on the server of Score's own agents. The program is
// the fake one: Claude Code's says it is signed in, Antigravity's can't be asked, and both print hand-made fixtures. No real
// program is started.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const CONNECTIONS = '/b/settings/connections'
const PROGRAMS = [
  {
    ...{ runtime: 'claude-code', label: 'Claude Code', short: 'cc', signedIn: 'Signed in' },
    ready: 'Ready · uses your Claude plan',
    accepts: 'can read any file my account can',
    note: 'counts on your plan’s limits',
  },
  {
    ...{ runtime: 'antigravity', label: 'Antigravity', short: 'ag', signedIn: 'Couldn’t check' },
    ready: 'Sign in by running agy in a terminal.',
    accepts: 'can use the network and its own Google sign-in',
    note: 'Google may use what you send, and people may read it',
  },
]

/** The pictures for the design check, when asked for (SCORE_CC_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_CC_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: false })
}
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
/** The Engines table ends inside its card's padding, as the heading above it does (CC-6a). */
const tableFits = (page: Page) =>
  expect
    .poll(async () => {
      const heading = await page.getByRole('heading', { name: 'Engines' }).boundingBox()
      const table = await page.locator('.bold-engines').boundingBox()
      return table!.width - heading!.width
    })
    .toBeLessThanOrEqual(1)
/** Puts a row in the middle of the window: a phone's bottom bar covers the last one otherwise. */
const centre = (page: Page, label: string) =>
  page
    .getByRole('row', { name: new RegExp(`^${label}`) })
    .evaluate((row) => row.scrollIntoView({ block: 'center' }))

test.beforeEach(async ({ page }) => {
  await pair(page, 'score-agent')
  await setScorePassword(page)
})

for (const { runtime, label, short, signedIn, ready, accepts, note } of PROGRAMS) {
  const row = (page: Page) => page.getByRole('row', { name: new RegExp(`^${label}`) })
  const engines = (page: Page) => page.locator('section[aria-labelledby="bold-engines-title"]')

  test(`${label}: there without a switch, given work, three turns at once and the fourth waits`, async ({
    page,
  }) => {
    test.setTimeout(150_000)
    const tag = Date.now().toString(36)
    const ids = [1, 2, 3, 4].map((n) => `${short}${n}-${tag}`)
    const [one, two, three, four] = ids as [string, string, string, string]
    await withLock('roster', async () => {
      await page.goto(CONNECTIONS)
      await expect(row(page)).toContainText(signedIn)
      await expect(engines(page).getByRole('switch')).toHaveCount(0)
      await expect(engines(page).getByText(/Turns at once|Use .+ on this computer/)).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /^Sign in with (?:Claude|Google|Antigravity)/ }),
      ).toHaveCount(0)
      try {
        await page.goto('/b/agents?add=agent')
        const dialog = page.getByRole('dialog', { name: 'Add an agent' })
        await dialog.getByLabel('Engine').selectOption(runtime)
        await expect(dialog.getByText(ready)).toBeVisible()
        await expect(dialog.getByText(note)).toBeVisible()
        await dialog.getByLabel('Name', { exact: true }).fill(one)
        await dialog.getByRole('checkbox', { name: new RegExp(`${label} ${accepts}`) }).check()
        await dialog.getByRole('button', { name: 'Add agent' }).click()
        await expectJoined(page, one)
        const access = page.getByRole('region', { name: 'Access' })
        await expect(access).toContainText('below 20% of a limit left')
        await expect(access).toContainText('schedules don’t start it')
        for (const id of [two, three, four])
          await api(page, 'coding-agents', {
            ...{ id, name: id, runtime, permission: 'read-only', acknowledgeReads: true },
            style: { color: '#19C39A', shape: 'hexagon' },
          })

        const room = await openRoom(page, short)
        const stop = (id: string) =>
          from(room, id).getByRole('button', { name: /^Stop reply from/ })
        for (const id of [one, two, three]) {
          await say(room, `@${id} [fixture:slow] take your time`)
          await expect(stop(id)).toBeVisible({ timeout: 30_000 })
        }
        await say(room, `@${four} please add a greeting`)
        const waits = `Waiting for its turn: 3 ${label} turns run at a time`
        await expect(from(room, four)).toContainText(waits, { timeout: 30_000 })
        await expect(page.getByText(waits)).toHaveCount(1)
        await shot(page, `${short}-chat-waits`)
        const stopped = (id: string) =>
          expect(from(room, id).filter({ hasText: 'This run was stopped.' })).toBeVisible({
            timeout: 30_000,
          })
        await stop(two).click()
        await stopped(two)
        await expect(page.getByText(waits)).toHaveCount(0, { timeout: 30_000 })
        // It is given the talk so far, the slow messages too, so its turn doesn't end by itself.
        for (const id of [one, three, four]) {
          await stop(id).click()
          await stopped(id)
        }
      } finally {
        for (const id of ids) await removeCodingAgent(page, id)
      }
    })
  })

  for (const colorScheme of ['dark', 'light'] as const)
    for (const width of [1440, 390])
      test.describe(`${label} ${colorScheme} ${width}px`, () => {
        test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })

        test('its row, the form and the agent’s access fit', async ({ page }) => {
          test.setTimeout(90_000)
          const id = `${short}-${colorScheme}-${width}-${Date.now().toString(36)}`
          const name = (what: string) => `${short}-${what}-${width}-${colorScheme}`
          await withLock('roster', async () => {
            try {
              await page.goto(CONNECTIONS)
              await expect(row(page)).toContainText(signedIn)
              await centre(page, label)
              await noSideScroll(page)
              await tableFits(page)
              await shot(page, name('connections'))
              await page.goto('/b/agents?add=agent')
              const dialog = page.getByRole('dialog', { name: 'Add an agent' })
              await dialog.getByLabel('Engine').selectOption(runtime)
              await expect(dialog.getByText(ready)).toBeVisible()
              await dialog.getByLabel('Name', { exact: true }).fill(id)
              await noSideScroll(page)
              await shot(page, name('add'))
              const agrees = dialog.getByRole('checkbox', {
                name: new RegExp(`${label} ${accepts}`),
              })
              await agrees.scrollIntoViewIfNeeded()
              await expect(dialog.getByText(note)).toBeInViewport()
              await shot(page, name('add-tick'))
              await agrees.check()
              await dialog.getByRole('button', { name: 'Add agent' }).click()
              await expectJoined(page, id)
              await page
                .getByText('This can’t be changed. For another engine')
                .scrollIntoViewIfNeeded()
              await noSideScroll(page)
              await shot(page, name('engine'))
              const access = page.getByRole('region', { name: 'Access' })
              await access.getByRole('button', { name: 'Change access' }).click()
              const tick = access.getByRole('checkbox', { name: 'May work on schedules' })
              await expect(tick).not.toBeChecked()
              await tick.check()
              await tick.scrollIntoViewIfNeeded()
              await noSideScroll(page)
              await shot(page, name('access'))
              await access.getByRole('button', { name: 'Save' }).click()
              await expect(access).toContainText('May work on schedules.')
            } finally {
              await removeCodingAgent(page, id)
            }
          })
        })
      })
}

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 390])
    test.describe(`not installed ${colorScheme} ${width}px`, () => {
      test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })

      test('a program that isn’t there says so and is no engine to pick (RT.CC-5)', async ({
        page,
      }) => {
        const missing = (label: string, program: string) => ({
          ...{ state: 'not_installed', version: null },
          message: `${label} (${program}) is not installed or not on PATH.`,
        })
        const gone = {
          'claude-code': missing('Claude Code', 'claude'),
          antigravity: missing('Antigravity', 'agy'),
        }
        // The server's own answers, but for the two programs.
        await page.route('**/api/coding-agents/runtimes', async (route) => {
          const response = await route.fetch()
          const { items } = (await response.json()) as { items: { runtime: string }[] }
          const json = {
            items: items.map((item) => ({ ...item, ...gone[item.runtime as keyof typeof gone] })),
          }
          await route.fulfill({ response, json })
        })
        await page.goto(CONNECTIONS)
        for (const { label } of PROGRAMS)
          await expect(page.getByRole('row', { name: new RegExp(`^${label}`) })).toContainText(
            /Not installed/,
          )
        await expect(page.getByRole('row', { name: /^Claude Code/ })).toContainText(
          'You get it at claude.com/claude-code.',
        )
        await centre(page, 'Claude Code')
        await noSideScroll(page)
        await tableFits(page)
        await shot(page, `not-installed-${width}-${colorScheme}`)
        await page.goto('/b/agents?add=agent')
        const dialog = page.getByRole('dialog', { name: 'Add an agent' })
        await expect(dialog.getByLabel('Engine').getByRole('option')).toHaveText([
          ...['Score runtime', 'Codex'],
        ])
        // The page asks again and again: an answer still on its way would outlive the test.
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })
    })
