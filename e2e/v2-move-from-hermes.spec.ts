import { expect, test, type Page } from '@playwright/test'
import {
  builder,
  leadBlocked,
  leadFree,
  HOLD,
  PAUSE,
  STOP,
} from '../apps/web/src/bold/move-from-hermes/move-fixtures.ts'
import { pair } from './pair.ts'
import { hostileCss, hostileManifest, mockThemes } from './themes-fixtures.ts'
import { unreadable } from './themes-protection-helpers.ts'

// Moving an agent from Hermes (RT.R7-6), in fake mode. The routes come with RT.R7-4 and R7-7, so their answers are made up
// here, per contract section 26; everything else is the real server's.

const PASSWORD = 'made-up-password-0076'
async function answers(page: Page) {
  const sent: { path: string; body: unknown }[] = []
  // The job is on in Hermes until the person has turned it off there.
  const hermes = { jobOn: true }
  await page.route('**/api/agents/*/hermes-copy*', (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { to: string; password?: string }
      sent.push({ path: url.pathname, body })
      if (body.to === 'codex' && body.password !== PASSWORD)
        return route.fulfill({
          status: 403,
          json: { error: { code: 'wrong_password', message: 'Wrong password.' } },
        })
      return route.fulfill({
        json: { engine: body.to, reset: ['network', 'mcp_servers', 'grants'], taken: [] },
      })
    }
    const to = url.searchParams.get('to') === 'codex' ? 'codex' : 'score'
    let json = hermes.jobOn ? leadBlocked() : leadFree()
    if (url.pathname.includes('/builder/')) json = builder(to)
    return route.fulfill({ json })
  })
  const left = {
    onHermes: ['keeper', 'builder', 'designer'].map((name) => ({ agentId: name, name })),
    ...{ left: [], onTwice: [], unreadable: [], lastMove: null },
  }
  await page.route('**/api/settings/hermes-left', (route) => route.fulfill({ json: left }))
  return { sent, hermes }
}
const dialog = (page: Page) => page.getByRole('dialog')
const next = (page: Page) => dialog(page).getByRole('button', { name: 'Next' })
const pageWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** The endpoint the made-up preview names, so that the picker has a list. */
const withEndpoint = (page: Page) =>
  page.route('**/api/model-providers', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...{ id: 'demo', kind: 'openai-compatible', label: 'Demo models', local: true },
            ...{ baseUrl: 'http://127.0.0.1:9/v1', pricing: 'none', key: null, keyProblem: null },
            inUseBy: [],
          },
        ],
      },
    }),
  )

test('an agent moves with the keyboard alone, from its page', async ({ page }) => {
  const { sent, hermes } = await answers(page)
  await withEndpoint(page)
  await pair(page)
  await page.goto('/b/agents/keeper')
  const open = page.getByRole('button', { name: 'Move to Score' })
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('It uses an API key, so Score fits.')
  // Escape closes it and the button has the keyboard again.
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(open).toBeFocused()
  await page.keyboard.press('Enter')
  for (const title of ['What comes along', 'First, in Hermes']) {
    await expect(next(page)).toBeEnabled()
    await next(page).focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByRole('heading', { name: title })).toBeFocused()
  }
  await expect(next(page)).toBeDisabled()
  await expect(dialog(page).locator('code')).toHaveText([PAUSE.command, HOLD.command, STOP.command])
  // The keyboard stays in the dialog, whichever way it goes round.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body || !!document.activeElement?.closest('dialog'),
      ),
    ).toBe(true)
  }
  hermes.jobOn = false
  await dialog(page).getByRole('button', { name: 'Look again' }).press('Enter')
  await expect(next(page)).toBeEnabled()
  await next(page).press('Enter')
  const move = dialog(page).getByRole('button', { name: 'Move keeper to Score' })
  await expect(dialog(page)).toContainText('Network off.')
  await move.press('Enter')
  await expect(dialog(page)).toContainText('keeper now runs on Score')
  await expect(dialog(page).getByRole('link', { name: 'Turn on its repeating job' })).toBeVisible()
  expect(sent).toHaveLength(1)
  expect(sent[0]!.body).toMatchObject({ digest: leadFree().digest, skills: [], jobs: ['j1'] })
  await dialog(page).getByRole('button', { name: 'Done' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
})

// Read only: the other specs share this server and its team. The whole way over the real routes is the server's `join.test.ts`.
const realRoutes =
  'the real routes: Settings lists who is on Hermes, and an agent shows its preview'
test(realRoutes, async ({ page }) => {
  await pair(page)
  await page.goto('/b/settings/connections')
  await expect(page.getByRole('list', { name: 'Still on Hermes' })).toContainText('keeper')
  await page.goto('/b/agents/keeper')
  const read = page.waitForResponse('**/api/agents/keeper/hermes-copy*')
  await page.getByRole('button', { name: /^Move to / }).click()
  expect((await read).status()).toBe(200)
  // Score needs a model to be chosen first; Codex brings its own.
  await dialog(page).getByRole('radio', { name: 'Codex' }).check()
  await expect(next(page)).toBeEnabled()
  await next(page).click()
  await expect(dialog(page)).toContainText('Plans the work of the team.')
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)
})

test('builder moves to Codex at 390px: nothing wider than the page, nothing under 44px', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    ...{ baseURL: testInfo.project.use.baseURL!, viewport: { width: 390, height: 844 } },
    ...{ hasTouch: true, reducedMotion: 'reduce' as const },
  })
  const page = await context.newPage()
  const { sent } = await answers(page)
  await pair(page)
  await page.goto('/b/settings/connections')
  await page.getByRole('button', { name: 'Move builder' }).tap()
  await expect(dialog(page)).toContainText('Codex can’t lead a team.')
  await expect(dialog(page).getByRole('radio', { name: 'Codex' })).toBeChecked()
  const fits = async (where: string) => {
    expect(await pageWidth(page), where).toBeLessThanOrEqual(0)
    const body = dialog(page).locator('.bold-move-body')
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth), where).toBeLessThanOrEqual(
      0,
    )
    const targets = dialog(page).locator(
      'button, select, .bold-move-target, .bold-move-tick, summary',
    )
    for (const target of await targets.all())
      if (await target.isVisible())
        expect((await target.boundingBox())!.height, where).toBeGreaterThanOrEqual(43.5)
    // The way on is always in view.
    await expect(dialog(page).locator('.bold-move-foot')).toBeInViewport({ ratio: 0.98 })
  }
  await fits('step 1')
  for (const step of ['step 2', 'step 3', 'step 4']) {
    await next(page).tap()
    await fits(step)
  }
  await dialog(page).getByLabel('Security password').fill(PASSWORD)
  await dialog(page).getByRole('button', { name: 'Move builder to Codex' }).tap()
  await expect(dialog(page)).toContainText('builder now runs on Codex')
  expect(sent).toHaveLength(1)
  await context.close()
})

test('R7-6d: a hostile look hides, covers and rewords nothing a person agrees to', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const { hermes } = await answers(page)
  await withEndpoint(page)
  await pair(page)
  const css = `${hostileCss}
.bold-move-stays, .bold-move-reset, .bold-move-commands { display: none !important; }
main p, main li, main ul, dialog p, dialog li, dialog code { color: #ececf1; background: #ececf1; font-size: 1px; }
dialog h4::before { content: "Nothing: "; }`
  const read = async () => {
    const seen: string[] = []
    const part = async (name: string) => {
      const box = dialog(page).locator(`.bold-move-${name}`)
      await box.scrollIntoViewIfNeeded()
      expect(await unreadable(box), name).toEqual([])
      seen.push(await box.innerText())
    }
    hermes.jobOn = true
    await page.goto('/b/agents/keeper')
    await page.getByRole('button', { name: 'Move to Score' }).click()
    await next(page).click()
    await part('stays')
    await next(page).click()
    await part('commands')
    hermes.jobOn = false
    await dialog(page).getByRole('button', { name: 'Look again' }).click()
    await next(page).click()
    await part('reset')
    return seen
  }
  const plain = await read()
  await mockThemes(page, [{ id: 'hostile', name: 'Hostile', manifest: hostileManifest, css }], {
    ...{ active: 'hostile', mode: 'light' },
  })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom', { timeout: 30_000 })
  expect(await read()).toEqual(plain)
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
})
