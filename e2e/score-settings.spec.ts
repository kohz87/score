import { expect, test, type Page, type Route } from '@playwright/test'
import { makeWorker, SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Where a Score agent's commands run, its connectors and its engine (RT.R3-16), in fake mode. Connectors, their agents, the
// network and the password are the real server's. What a connector's server would list and the blockers of an
// engine change are made up here, per contract section 24: fake mode asks no outside server. One engine change is real.
test.describe.configure({ mode: 'serial' })
const PASSWORD = SCORE_PASSWORD
const digest = (letter: string) => letter.repeat(64)
let page: Page
let agent: string

test.beforeAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL!,
    reducedMotion: 'reduce',
  })
  page = await context.newPage()
  agent = await makeWorker(page)
  await setScorePassword(page)
})
test.afterAll(() => page.context().close())

const place = () => page.getByRole('form', { name: 'Where its commands run' })
const profile = async () =>
  (await (await page.request.get(`/api/agents/${agent}/profile`)).json()) as { network: boolean }

test('network on: a wrong password changes nothing, the right one does', async () => {
  await page.goto(`/b/agents/${agent}`)
  await expect(place()).toContainText('Commands in this folder can change its Git settings')
  await place().getByLabel('Commands may use the network').check()
  await expect(place()).toContainText('Questions you allowed for this job will be asked again.')
  await place().getByLabel('Security password').fill('not-the-password')
  await place().getByRole('button', { name: 'Save' }).click()
  await expect(place().getByRole('alert')).toBeVisible()
  expect((await profile()).network).toBe(false)
  await expect(place().getByLabel('Security password')).toHaveValue('')
  await place().getByLabel('Security password').fill(PASSWORD)
  await place().getByRole('button', { name: 'Save' }).click()
  await expect(place()).toContainText('Saved. It counts from the next command.')
  expect((await profile()).network).toBe(true)
})

test('Settings › Computer says what is ready', async () => {
  await page.goto('/b/settings/computer')
  await expect(page.getByRole('heading', { name: 'Computer', exact: true })).toBeVisible()
  await expect(page.locator('.bold-computer-rows > li')).toHaveCount(2)
})

test('a connector is added and ticked for an agent', async () => {
  await page.goto('/b/connectors')
  await page.getByRole('button', { name: 'Add your own' }).click()
  const form = page.getByRole('form', { name: 'Add a connector' })
  await expect(form.getByLabel('Name', { exact: true })).toBeFocused()
  await form.getByLabel('Name', { exact: true }).fill('Tickets')
  await form.getByLabel('Address').fill('https://mcp.example.com/mcp')
  await form.getByRole('button', { name: 'Add connector' }).click()
  await expect(page).toHaveURL(/connector=tickets/)
  await page.getByRole('checkbox').first().waitFor()
  await page.goto(`/b/agents/${agent}`)
  const tools = page.getByRole('group', { name: 'Connectors it may use' })
  await tools.getByRole('checkbox', { name: /Tickets/ }).click()
  // Ticked once the server says so.
  await expect(tools.getByRole('checkbox', { name: /Tickets/ })).toBeChecked()
  await page.reload()
  await expect(tools.getByRole('checkbox', { name: /Tickets/ })).toBeChecked()
})

test('"Runs without asking" takes the password; a changed tool asks again', async () => {
  const tool = {
    ...{ name: 'search_tickets', description: 'Finds tickets by their words', digest: digest('a') },
    ...{ level: 'ask', changed: false, gone: false, saysReadOnly: true },
  }
  let now = tool
  // Never taken away again: while the last stand-in goes, the browser may let the next test's first request pass.
  let standsIn = true
  await page.route(/\/api\/mcp-servers(\/|\?|$)/, async (route: Route) => {
    if (!standsIn) return route.fallback()
    const request = route.request()
    if (request.method() === 'PUT' && request.url().includes('/tools/')) {
      const body = request.postDataJSON() as { level: string; password?: string }
      if (body.level === 'run' && body.password !== PASSWORD)
        return route.fulfill({
          status: 403,
          json: { error: { code: 'wrong_password', message: 'Wrong password.' } },
        })
      now = { ...now, level: body.level, changed: false }
      return route.fulfill({ json: now })
    }
    const response = await route.fetch()
    const body = (await response.json()) as { items?: { tools: unknown[] }[] }
    for (const item of body.items ?? []) item.tools = [now]
    return route.fulfill({ response, json: body })
  })
  await page.goto('/b/connectors?connector=tickets')
  const row = page.locator('[data-tool="search_tickets"]')
  const level = row.getByLabel('What search_tickets may do')
  await expect(level).toHaveValue('ask')
  await expect(row).toContainText('The server says it only reads. Score can’t check that.')
  await level.selectOption('run')
  await row.getByLabel('Security password').fill('not-the-password')
  await row.getByRole('button', { name: 'Let it run' }).click()
  await expect(row.getByRole('alert')).toBeVisible()
  await row.getByLabel('Security password').fill(PASSWORD)
  await row.getByRole('button', { name: 'Let it run' }).click()
  await expect(row.getByLabel('Security password')).toHaveCount(0)
  await expect(level).toHaveValue('run')
  now = { ...now, digest: digest('b'), level: 'ask', changed: true }
  await page.reload()
  await expect(row).toContainText('Changed since you allowed it: asks again')
  await expect(level).toHaveValue('ask')
  standsIn = false
})

test('an engine change stops at a blocker, and goes through without one', async () => {
  let blockers = [{ kind: 'schedule', id: 's1', label: 'Nightly check', target: 'schedule' }]
  await page.route(`**/api/agents/${agent}/engine*`, (route) =>
    route.fulfill({
      json:
        route.request().method() === 'PUT'
          ? { engine: 'codex', reset: ['network', 'mcp_servers'], taken: [] }
          : {
              ...{ from: 'score', to: 'codex', blockers },
              instructions: {
                text: 'Runs commands.',
                bytes: 14,
                limit: 32_768,
                digest: digest('c'),
              },
              access: 'read-only',
            },
    }),
  )
  await page.goto(`/b/agents/${agent}`)
  const engine = page.getByRole('combobox', { name: 'Engine' })
  await engine.selectOption('codex')
  const dialog = page.getByRole('dialog', { name: /on Codex/ })
  await expect(dialog.getByRole('link', { name: 'Nightly check' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Change the engine' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(engine).toBeFocused()
  await expect(engine).toHaveValue('score')
  blockers = []
  await engine.selectOption('codex')
  await expect(dialog).toContainText('Runs commands.')
  await dialog.getByLabel('Security password').fill(PASSWORD)
  await dialog.getByRole('button', { name: 'Change the engine' }).click()
  await expect(dialog).toContainText('The network is off again.')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toHaveCount(0)
  await page.unroute(`**/api/agents/${agent}/engine*`)
})

test('the real change: to Codex with the text that was shown, and back', async () => {
  const worker = await makeWorker(page)
  await page.goto(`/b/agents/${worker}`)
  const engine = page.getByRole('combobox', { name: 'Engine' })
  const dialog = page.getByRole('dialog')
  const change = dialog.getByRole('button', { name: 'Change the engine' })
  await engine.selectOption('codex')
  await expect(dialog).toContainText('On Codex it may only read.')
  await dialog.getByLabel('Security password').fill('not-the-password')
  await change.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByLabel('Security password')).toHaveValue('')
  await dialog.getByLabel('Security password').fill(PASSWORD)
  await change.click()
  await expect(dialog).toContainText('runs on Codex now')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(engine).toHaveValue('codex')
  await page.reload()
  await expect(engine).toHaveValue('codex')
  await engine.selectOption('score')
  await expect(dialog).toContainText('Its chats stay.')
  await page.keyboard.press('Escape')
  await expect(engine).toHaveValue('codex')
})

test('three widths, dark and light: nothing wider than the page, no target under 44px on a phone', async () => {
  test.setTimeout(90_000)
  for (const colorScheme of ['dark', 'light'] as const)
    for (const width of [390, 1000, 1440])
      for (const path of [
        `/b/agents/${agent}`,
        '/b/connectors',
        '/b/connectors?connector=tickets',
        '/b/settings/computer',
      ]) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.setViewportSize({ width, height: 900 })
        await page.goto(path)
        const part = page
          .locator('.bold-place-form, #connectors-title, .bold-connector-tools, .bold-computer')
          .first()
        await expect(part).toBeVisible()
        const where = `${colorScheme} ${width} ${path}`
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          where,
        ).toBeLessThanOrEqual(0)
        if (width !== 390) continue
        const targets = page.locator(
          '.bold-place-form :is(button, select, label.check, .bold-place-choice), .bold-connector-ticks label, .bold-connector-list button, .bold-connector-back, .bold-connector-head button, .bold-computer button',
        )
        // All at one moment, and again if one was just being drawn: a page that is still loading may put it up later.
        await expect(async () => {
          const heights = await targets.evaluateAll((all) =>
            all.map((target) => ({
              text: (target as HTMLElement).innerText,
              height: target.getBoundingClientRect().height,
            })),
          )
          for (const { text, height } of heights)
            expect(height, `${where} ${text}`).toBeGreaterThanOrEqual(43.5)
        }).toPass({ timeout: 5_000 })
      }
})
