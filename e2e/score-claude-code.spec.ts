import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { expectJoined } from './add-agent-helpers.ts'
import { from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Claude Code behind its switch (RT.CC-1), on the server of Score's own agents, which has the security password. The program
// is the fake one: it says it is signed in, and prints hand-made fixtures. No real program is started.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const CONNECTIONS = '/b/settings/connections'
const NAME = 'Use Claude Code on this computer'
const web = { 'x-score-client': 'web' }
const panel = (page: Page) => page.getByRole('form', { name: NAME })
const theSwitch = (page: Page) => page.getByRole('switch', { name: NAME })
const row = (page: Page) => page.getByRole('row', { name: /^Claude Code/ })

/** The pictures for the design check, when asked for (SCORE_CC_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_CC_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: false })
}
const set = async (page: Page, data: object) => {
  const answer = await page.request.patch('/api/coding-agents/switches/claude-code', {
    headers: web,
    data,
  })
  expect(answer.ok(), await answer.text()).toBe(true)
}
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)

test.beforeEach(async ({ page }) => {
  await pair(page, 'score-agent')
  await setScorePassword(page)
})

test('off at first; turned on, given work, waiting for its turn, and turned off again', async ({
  page,
}) => {
  test.setTimeout(150_000)
  const tag = Date.now().toString(36)
  const [one, two] = [`cc1-${tag}`, `cc2-${tag}`]
  await withLock('roster', async () => {
    await page.goto('/b/agents?add=agent')
    const dialog = page.getByRole('dialog', { name: 'Add an agent' })
    const engines = dialog.getByLabel('Engine').getByRole('option')
    await expect(engines.filter({ hasText: 'Codex' })).toHaveCount(1)
    await expect(engines.filter({ hasText: 'Claude Code' })).toHaveCount(0)

    await page.goto(CONNECTIONS)
    await expect(theSwitch(page)).not.toBeChecked()
    await expect(row(page)).toHaveCount(0)
    await theSwitch(page).click()
    await panel(page).getByLabel('Security password').fill('not-the-password')
    await panel(page).getByRole('button', { name: 'Turn on' }).click()
    await expect(panel(page).getByRole('alert')).toBeVisible()
    await expect(theSwitch(page)).not.toBeChecked()
    await panel(page).getByLabel('Security password').fill(SCORE_PASSWORD)
    await panel(page).getByRole('button', { name: 'Turn on' }).click()
    await expect(theSwitch(page)).toBeChecked()
    try {
      await expect(row(page)).toContainText('Signed in')
      await expect(page.getByRole('button', { name: /Sign in with Claude/ })).toHaveCount(0)
      await expect(panel(page).getByLabel(/Turns at once/)).toHaveValue('1')

      for (const id of [one, two]) {
        await page.goto('/b/agents?add=agent')
        await dialog.getByLabel('Engine').selectOption('claude-code')
        await expect(dialog.getByText('Ready · uses your Claude plan')).toBeVisible()
        await dialog.getByLabel('Name', { exact: true }).fill(id)
        await dialog
          .getByRole('checkbox', { name: /Claude Code can read any file my account can/ })
          .check()
        await dialog.getByRole('button', { name: 'Add agent' }).click()
        await expectJoined(page, id)
      }
      const access = page.getByRole('region', { name: 'Access' })
      await expect(access).toContainText('below 20% of a limit left')
      await expect(access).toContainText('repeating jobs don’t start it')

      const room = await openRoom(page, 'claude')
      await say(room, `@${one} [fixture:slow] take your time`)
      const stop = (id: string) => from(room, id).getByRole('button', { name: /^Stop reply from/ })
      await expect(stop(one)).toBeVisible({ timeout: 30_000 })
      await say(room, `@${two} please add a greeting`)
      const waits = 'Waiting for its turn: one Claude Code turn runs at a time'
      await expect(from(room, two)).toContainText(waits, { timeout: 30_000 })
      await expect(page.getByText(waits)).toHaveCount(1)
      await shot(page, 'chat-waits')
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
        'Claude Code is turned off. You can turn it on in Settings › Connections.',
      )
    } finally {
      await set(page, { on: false })
      for (const id of [one, two]) await removeCodingAgent(page, id)
    }
  })
})

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 390])
    test.describe(`${colorScheme} ${width}px`, () => {
      test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })

      test('the switch, the form and the agent’s access fit', async ({ page }) => {
        test.setTimeout(90_000)
        const id = `cc-${colorScheme}-${width}-${Date.now().toString(36)}`
        const name = (what: string) => `${what}-${width}-${colorScheme}`
        await withLock('roster', async () => {
          try {
            await page.goto(CONNECTIONS)
            await panel(page).scrollIntoViewIfNeeded()
            await noSideScroll(page)
            await shot(page, name('switch-off'))
            await theSwitch(page).click()
            await panel(page).getByRole('button', { name: 'Not now' }).scrollIntoViewIfNeeded()
            await noSideScroll(page)
            await shot(page, name('switch-asks'))
            await set(page, { on: true, password: SCORE_PASSWORD })
            await page.reload()
            await expect(row(page)).toContainText('Signed in')
            await panel(page).scrollIntoViewIfNeeded()
            await noSideScroll(page)
            await shot(page, name('switch-on'))

            await page.goto('/b/agents?add=agent')
            const dialog = page.getByRole('dialog', { name: 'Add an agent' })
            await dialog.getByLabel('Engine').selectOption('claude-code')
            await expect(dialog.getByText('Ready · uses your Claude plan')).toBeVisible()
            await dialog.getByLabel('Name', { exact: true }).fill(id)
            await noSideScroll(page)
            await shot(page, name('add'))
            await dialog.getByRole('checkbox', { name: /Claude Code can read/ }).check()
            await dialog.getByRole('button', { name: 'Add agent' }).click()
            await expectJoined(page, id)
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
            await set(page, { on: false })
            await removeCodingAgent(page, id)
          }
        })
      })
    })
