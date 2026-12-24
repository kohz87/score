import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { expectJoined } from './add-agent-helpers.ts'
import { from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Claude Code (RT.CC-1) and Antigravity (RT.CC-2) behind their switches, on the server of Score's own agents, which has the security password. The program
// is the fake one: Claude Code's says it is signed in, Antigravity's can't be asked, and both print hand-made fixtures. No real program is started.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const CONNECTIONS = '/b/settings/connections'
const PROGRAMS = [
  {
    ...{ runtime: 'claude-code', label: 'Claude Code', short: 'cc', signedIn: 'Signed in' },
    ready: 'Ready · uses your Claude plan',
    accepts: 'can read any file my account can',
  },
  {
    ...{ runtime: 'antigravity', label: 'Antigravity', short: 'ag', signedIn: 'Couldn’t check' },
    ready: 'Sign in by running agy in a terminal.',
    accepts: 'can use the network and its own Google sign-in',
  },
]
const web = { 'x-score-client': 'web' }

/** The pictures for the design check, when asked for (SCORE_CC_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_CC_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: false })
}
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)

test.beforeEach(async ({ page }) => {
  await pair(page, 'score-agent')
  await setScorePassword(page)
})

for (const { runtime, label, short, signedIn, ready, accepts } of PROGRAMS) {
  const NAME = `Use ${label} on this computer`
  const panel = (page: Page) => page.getByRole('form', { name: NAME })
  const theSwitch = (page: Page) => page.getByRole('switch', { name: NAME })
  const row = (page: Page) => page.getByRole('row', { name: new RegExp(`^${label}`) })
  const set = async (page: Page, data: object) => {
    const answer = await page.request.patch(`/api/coding-agents/switches/${runtime}`, {
      headers: web,
      data,
    })
    expect(answer.ok(), await answer.text()).toBe(true)
  }

  test(`${label}: there from the start; turned off, on again with the password, given work, waiting for its turn`, async ({
    page,
  }) => {
    test.setTimeout(150_000)
    const tag = Date.now().toString(36)
    const [one, two] = [`${short}1-${tag}`, `${short}2-${tag}`]
    await withLock('roster', async () => {
      await page.goto('/b/agents?add=agent')
      const dialog = page.getByRole('dialog', { name: 'Add an agent' })
      const engines = dialog.getByLabel('Engine').getByRole('option')
      await expect(engines.filter({ hasText: 'Codex' })).toHaveCount(1)
      await expect(engines.filter({ hasText: label })).toHaveCount(1)

      // Nobody touched the switch of this home (RT.CC-5). Off counts at once.
      await page.goto(CONNECTIONS)
      await expect(theSwitch(page)).toBeChecked()
      await expect(row(page)).toContainText(signedIn)
      await theSwitch(page).click()
      await expect(theSwitch(page)).not.toBeChecked()
      await expect(row(page)).toHaveCount(0)
      await page.goto('/b/agents?add=agent')
      await expect(engines.filter({ hasText: 'Codex' })).toHaveCount(1)
      await expect(engines.filter({ hasText: label })).toHaveCount(0)

      await page.goto(CONNECTIONS)
      await theSwitch(page).click()
      await panel(page).getByLabel('Security password').fill('not-the-password')
      await panel(page).getByRole('button', { name: 'Turn on' }).click()
      await expect(panel(page).getByRole('alert')).toBeVisible()
      await expect(theSwitch(page)).not.toBeChecked()
      await panel(page).getByLabel('Security password').fill(SCORE_PASSWORD)
      await panel(page).getByRole('button', { name: 'Turn on' }).click()
      await expect(theSwitch(page)).toBeChecked()
      try {
        await expect(row(page)).toContainText(signedIn)
        await expect(
          page.getByRole('button', { name: /^Sign in with (?:Claude|Google|Antigravity)/ }),
        ).toHaveCount(0)
        await expect(panel(page).getByLabel(/Turns at once/)).toHaveValue('1')

        for (const id of [one, two]) {
          await page.goto('/b/agents?add=agent')
          await dialog.getByLabel('Engine').selectOption(runtime)
          await expect(dialog.getByText(ready)).toBeVisible()
          await dialog.getByLabel('Name', { exact: true }).fill(id)
          await dialog
            .getByRole('checkbox', {
              name: new RegExp(`${label} ${accepts}`),
            })
            .check()
          await dialog.getByRole('button', { name: 'Add agent' }).click()
          await expectJoined(page, id)
        }
        const access = page.getByRole('region', { name: 'Access' })
        await expect(access).toContainText('below 20% of a limit left')
        await expect(access).toContainText('schedules don’t start it')

        const room = await openRoom(page, short)
        await say(room, `@${one} [fixture:slow] take your time`)
        const stop = (id: string) =>
          from(room, id).getByRole('button', { name: /^Stop reply from/ })
        await expect(stop(one)).toBeVisible({ timeout: 30_000 })
        await say(room, `@${two} please add a greeting`)
        const waits = `Waiting for its turn: one ${label} turn runs at a time`
        await expect(from(room, two)).toContainText(waits, { timeout: 30_000 })
        await expect(page.getByText(waits)).toHaveCount(1)
        await shot(page, `${short}-chat-waits`)
        await stop(one).click()
        await expect(from(room, one).filter({ hasText: 'This run was stopped.' })).toBeVisible({
          timeout: 30_000,
        })
        await expect(page.getByText(waits)).toHaveCount(0, { timeout: 30_000 })
        // It is given the talk so far, the slow first message too, so its turn doesn't end by itself.
        await stop(two).click()
        await expect(from(room, two).filter({ hasText: 'This run was stopped.' })).toBeVisible({
          timeout: 30_000,
        })

        await page.goto(CONNECTIONS)
        await theSwitch(page).click()
        await expect(theSwitch(page)).not.toBeChecked()
        await expect(row(page)).toHaveCount(0)
        await page.goto(`/b/agents/${one}`)
        await expect(page.getByRole('region', { name: 'Needs attention' })).toContainText(
          `${label} is turned off. You can turn it on in Settings › Connections.`,
        )
      } finally {
        await set(page, { on: true, password: SCORE_PASSWORD })
        for (const id of [one, two]) await removeCodingAgent(page, id)
      }
    })
  })

  for (const colorScheme of ['dark', 'light'] as const)
    for (const width of [1440, 390])
      test.describe(`${label} ${colorScheme} ${width}px`, () => {
        test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })

        test('the switch, the form and the agent’s access fit', async ({ page }) => {
          test.setTimeout(90_000)
          const id = `${short}-${colorScheme}-${width}-${Date.now().toString(36)}`
          const name = (what: string) => `${short}-${what}-${width}-${colorScheme}`
          await withLock('roster', async () => {
            try {
              await page.goto(CONNECTIONS)
              await panel(page).scrollIntoViewIfNeeded()
              await noSideScroll(page)
              await shot(page, name('switch-on'))
              await theSwitch(page).click()
              await expect(panel(page)).toContainText('Score doesn’t start it while this is off.')
              await noSideScroll(page)
              await shot(page, name('switch-off'))
              await theSwitch(page).click()
              await panel(page).getByRole('button', { name: 'Not now' }).scrollIntoViewIfNeeded()
              await noSideScroll(page)
              await shot(page, name('switch-asks'))
              await set(page, { on: true, password: SCORE_PASSWORD })
              await page.reload()
              await expect(row(page)).toContainText(signedIn)
              await page.goto('/b/agents?add=agent')
              const dialog = page.getByRole('dialog', { name: 'Add an agent' })
              await dialog.getByLabel('Engine').selectOption(runtime)
              await expect(dialog.getByText(ready)).toBeVisible()
              await dialog.getByLabel('Name', { exact: true }).fill(id)
              await noSideScroll(page)
              await shot(page, name('add'))
              await dialog
                .getByRole('checkbox', { name: new RegExp(`${label} ${accepts}`) })
                .check()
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
              await set(page, { on: true, password: SCORE_PASSWORD })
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
        for (const [path, inner] of [
          ['switches', 'program'],
          ['runtimes', null],
        ] as const)
          await page.route(`**/api/coding-agents/${path}`, async (route) => {
            const response = await route.fetch()
            const { items } = (await response.json()) as { items: { runtime: string }[] }
            const json = {
              items: items.map((item) => {
                const over = gone[item.runtime as keyof typeof gone]
                if (!over) return item
                return inner
                  ? { ...item, program: { ...over, signedIn: 'unknown' } }
                  : { ...item, ...over }
              }),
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
        await page.getByRole('heading', { name: 'Engines' }).scrollIntoViewIfNeeded()
        await noSideScroll(page)
        await shot(page, `not-installed-${width}-${colorScheme}`)
        await page.goto('/b/agents?add=agent')
        const dialog = page.getByRole('dialog', { name: 'Add an agent' })
        await expect(dialog.getByLabel('Engine').getByRole('option')).toHaveText([
          ...['Score runtime', 'Codex', 'Hermes'],
        ])
      })
    })
