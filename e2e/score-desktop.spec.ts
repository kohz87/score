import { expect, test, type Browser, type Page } from '@playwright/test'
import { noSideScroll, shot, withAgents } from './goal-helpers.ts'
import { pair } from './pair.ts'
import { makeWorker, SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Decision 263 with made-up programs and fake mode's desktop: an agent gets a Linux desktop in the browser's place, looks at the app
// there while a person watches from every page that leads to it, is taken over and goes on. The last test takes the program that
// operates it away, so all stand in one row.
test.describe.configure({ mode: 'default' })
test.use({ reducedMotion: 'reduce' })

const web = { 'x-score-client': 'web' }
const sizes = [
  [1920, 1080],
  [1440, 900],
  [768, 1024],
  [390, 844],
] as const
const open = async (browser: Browser, width: number, height: number) => {
  const page = await browser.newPage({
    ...{ colorScheme: 'light', reducedMotion: 'reduce' },
    baseURL: test.info().project.use.baseURL!,
    viewport: { width, height },
  })
  page.setDefaultTimeout(20_000)
  return page
}
/** In both schemes, and nothing scrolls sideways. */
async function both(page: Page, name: string) {
  await noSideScroll(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await shot(page, `${name}-${page.viewportSize()!.width}-${colorScheme}`)
  }
}
const cardOf = (page: Page) => page.getByRole('region', { name: 'Screen', exact: true })
/** Where everything below the switches stands. */
const places = (page: Page) =>
  cardOf(page).evaluate((card) =>
    [card, ...card.querySelectorAll('p, label, a, button')].map((one) => {
      const { top, height } = one.getBoundingClientRect()
      return [Math.round(top + window.scrollY), Math.round(height)]
    }),
  )
async function patch(page: Page, url: string, data: object) {
  const done = await page.request.patch(url, { headers: web, data })
  expect(done.ok(), await done.text()).toBe(true)
}
async function sayHowItStarts(page: Page, id: string) {
  const url = `/api/coding-agents/${id}/work-app`
  const { folders } = (await (await page.request.get(url)).json()) as { folders: { folder: string }[] } // prettier-ignore
  const [address, command] = ['http://localhost:3000', 'node server.mjs']
  const data = {
    folder: folders[0]!.folder,
    command,
    address,
    values: [],
    password: SCORE_PASSWORD,
  }
  const put = await page.request.put(url, { headers: web, data })
  expect(put.ok(), await put.text()).toBe(true)
}

for (const [width, height] of sizes)
  test(`an agent works on its Linux desktop, watched and taken over, at ${width}px`, async ({
    browser,
  }) => {
    test.setTimeout(300_000)
    const page = await open(browser, width, height)
    // Where the page has one column nothing of it can be changed.
    const phone = width <= 900
    await withAgents(
      page,
      `desk${width}`,
      async (ids) => {
        const [atlas, birch] = ids as [string, string]
        const card = cardOf(page)
        const turn = (name: string) => card.getByRole('switch', { name, exact: true })
        const dialog = page.getByRole('dialog')
        // The app is the one of who writes; its own switch is only on to say it.
        await patch(page, `/api/coding-agents/${atlas}`, { browser: true })
        await sayHowItStarts(page, atlas)

        await page.goto(`/b/agents/${birch}#agent-screen`)
        await expect(card).toContainText('It uses Cua Driver there.')
        if (phone) {
          await expect(card.getByRole('switch')).toHaveCount(0)
          await patch(page, `/api/coding-agents/${birch}`, { desktop: true })
          await page.reload()
          await expect(card).toContainText('Desktop On')
        } else {
          await expect(turn('Desktop')).toBeEnabled()
          await card.scrollIntoViewIfNeeded()
          await both(page, 'card-none')
          const none = await places(page)
          await turn('Browser').click()
          await expect(turn('Browser')).toBeChecked()
          await expect(card).toContainText('Say how it starts')
          expect(await places(page)).toEqual(none)
          await turn('Desktop').click()
          await expect(dialog).toContainText('Only one can be on.')
          await both(page, 'card-instead')
          await dialog.getByRole('button', { name: 'Use the desktop' }).click()
          await expect(turn('Desktop')).toBeChecked()
          await expect(turn('Browser')).not.toBeChecked()
          await expect(dialog).toHaveCount(0)
          expect(await places(page)).toEqual(none)
        }
        await card.scrollIntoViewIfNeeded()
        await both(page, 'card-desktop')

        await page.goto(`/b?with=${atlas}`)
        await page
          .getByRole('combobox', { name: /^Message/ })
          .fill(`/goal Every page fits a phone. [watch] @${birch} looks after each round.`)
        await page.getByRole('button', { name: /^Send/ }).first().click()
        const goal = page.getByRole('region', { name: 'Goal', exact: true }).last()
        await goal.getByRole('button', { name: /^More/ }).click()
        await goal.getByRole('button', { name: /^Birch/ }).click()
        // Only what this agent has.
        await expect(goal.getByText('Browser', { exact: true })).toHaveCount(0)
        await goal.getByText('Desktop', { exact: true }).click()
        await both(page, 'goal-card')
        await goal.getByRole('button', { name: /^Done when/ }).click()
        await goal.getByRole('button', { name: 'Add something to see' }).click()
        await goal.getByRole('textbox', { name: 'Something to be seen' }).fill('Every button fits.')
        await goal.getByRole('button', { name: 'Start', exact: true }).click()

        // While it looks: from Results, Work status, Screens, and on its own page.
        const status = () => page.request.get(`/api/agents/${birch}/bot-screen`).then((one) => one.json()) // prettier-ignore
        await expect.poll(status, { timeout: 60_000 }).toMatchObject({ state: 'running', kind: 'desktop' }) // prettier-ignore
        const here = `/b/screen/${birch}`
        if (phone) await page.getByRole('button', { name: 'Results', exact: true }).first().click()
        const live = page.getByRole('link', { name: 'Birch, live. Open screen' })
        await expect(live).toHaveAttribute('href', here)
        await expect(page.getByRole('link', { name: 'Watch Birch’s desktop' })).toHaveAttribute('href', here) // prettier-ignore
        await both(page, 'results')
        await page.goto('/b/screens')
        await expect(page.getByRole('link', { name: 'Birch, live. Open screen' })).toContainText('Birch’s desktop') // prettier-ignore
        await both(page, 'screens')
        await page.goto(here)
        await expect(page.getByText('Watching · read-only')).toBeVisible()
        await expect(page.getByText(/^A Linux desktop in a box of its own/)).toBeVisible()
        await expect(page.getByRole('img', { name: 'Birch’s desktop, live' }).or(page.getByRole('img', { name: 'Birch’s screen, live' })).first()).toBeVisible() // prettier-ignore
        await both(page, 'live')

        await page.request.post('/api/session/security/lock', { headers: web })
        await page.getByRole('button', { name: 'Take over' }).click()
        const confirm = page.getByRole('form', { name: 'Take over Birch’s desktop?' })
        await expect(confirm).toContainText('Birch’s desktop tools pause until you hand back.')
        await both(page, 'take-over')
        await confirm.getByLabel('Security password').fill(SCORE_PASSWORD)
        await confirm.getByRole('button', { name: 'Take over' }).click()
        const screen = page.getByRole('application', { name: 'Birch’s desktop: you have control' })
        await expect(screen).toBeVisible()
        await both(page, 'control')
        await page.getByRole('button', { name: 'Give back control' }).click()
        await expect(page.getByText('Watching · read-only')).toBeVisible()

        await page.goto(`/b?with=${atlas}`)
        const met = page.getByRole('region', { name: 'Goal met' })
        await expect(met).toBeVisible({ timeout: 150_000 })
        await expect(met).toContainText('1 found, 1 repaired')
        await both(page, 'met')
        // The steps stay, as those of a desktop.
        await page.goto(here)
        const steps = page.getByRole('region', { name: 'What Birch did' })
        await expect(steps.getByRole('button', { name: /Desktop: Looks at number 1 again/ })).toBeVisible() // prettier-ignore
        await steps
          .getByRole('button', { name: /Desktop: Clicks at 110, 105/ })
          .last()
          .click()
        await expect(page.getByRole('slider')).toHaveAttribute('aria-valuetext', /: Desktop at /)
        await expect(page.getByRole('group', { name: 'Linux desktop' }).getByText('Linux desktop')).toBeVisible() // prettier-ignore
        await expect(page.getByText('about:blank')).toHaveCount(0)
        await both(page, 'steps')
      },
      'codex',
    )
    await page.close()
  })

test('one that can’t start says why, on the pages of both kinds of agent, and can’t be turned on', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const page = await open(browser, 1440, 900)
  const worker = await makeWorker(page)
  await setScorePassword(page)
  const driver = '/api/settings/linux-desktop/driver'
  const views = async (name: string) => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await page.goto(`/b/agents/${worker}#agent-screen`)
      // The same address again would load nothing.
      await page.reload()
      await expect(cardOf(page)).toContainText('It uses Cua Driver there.')
      await page.waitForLoadState('networkidle')
      await cardOf(page).scrollIntoViewIfNeeded()
      await both(page, name)
    }
  }
  await views('score-card')
  const gone = await page.request.delete(driver, { headers: web })
  expect(gone.ok(), await gone.text()).toBe(true)
  try {
    await views('score-card-not-set-up')
    await expect(cardOf(page).getByText('Not set up yet.')).toBeVisible()
    await expect(cardOf(page).getByRole('switch', { name: 'Desktop' })).toBeDisabled()
    await expect(cardOf(page).getByRole('switch', { name: 'Browser' })).toBeEnabled()
    await page.goto('/b/settings/computer')
    await expect(page.getByText('Linux desktops', { exact: true })).toBeVisible()
    await page.getByText('Linux desktops', { exact: true }).scrollIntoViewIfNeeded()
    await both(page, 'settings-not-set-up')
    await page.setViewportSize({ width: 1440, height: 900 })
    await both(page, 'settings-not-set-up')
  } finally {
    const back = await page.request.post(driver, {
      headers: web,
      data: { password: SCORE_PASSWORD },
    })
    expect(back.ok(), await back.text()).toBe(true)
  }
  await pair(page, 'score-agent')
  await page.close()
})
