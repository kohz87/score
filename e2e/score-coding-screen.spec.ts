import { expect, test, type Page } from '@playwright/test'
import { noSideScroll, shot, withAgents } from './goal-helpers.ts'
import { SCORE_PASSWORD } from './score-worker.ts'

// Decisions 249 to 251 with made-up programs: a person gives two coding agents a browser and says how the app starts. Atlas (Claude
// Code) writes, Birch (Codex) looks at the app in its browser, notes what is wrong with a picture, and sees it repaired later.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const looks = [
  { colorScheme: 'dark', width: 1440, height: 900 },
  { colorScheme: 'light', width: 1920, height: 1080 },
  { colorScheme: 'dark', width: 390, height: 844 },
] as const
const web = { 'x-score-client': 'web' }

/** On a phone nothing of it can be changed, so there the test does it as a computer would. */
async function byRequest(page: Page, ids: string[]) {
  for (const id of ids) {
    const on = await page.request.patch(`/api/coding-agents/${id}`, { headers: web, data: { browser: true } }) // prettier-ignore
    expect(on.ok(), await on.text()).toBe(true)
  }
  const url = `/api/coding-agents/${ids[0]}/work-app`
  const { folders } = (await (await page.request.get(url)).json()) as { folders: { folder: string }[] } // prettier-ignore
  const put = await page.request.put(url, {
    headers: web,
    data: {
      ...{
        folder: folders[0]!.folder,
        command: 'node server.mjs',
        address: 'http://localhost:3000',
      },
      ...{ values: [], password: SCORE_PASSWORD },
    },
  })
  expect(put.ok(), await put.text()).toBe(true)
}

for (const { colorScheme, width, height } of looks)
  test(`an agent looks at the app in its own browser, ${colorScheme} at ${width}px`, async ({
    browser,
  }) => {
    test.setTimeout(240_000)
    const page = await browser.newPage({
      ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
      viewport: { width, height },
    })
    page.setDefaultTimeout(20_000)
    const name = (what: string) => `screen-${what}-${width}-${colorScheme}`
    await withAgents(
      page,
      `scr${width}`,
      async (ids) => {
        const [atlas, birch] = ids
        const card = page.getByRole('region', { name: 'Screen', exact: true })
        if (width === 390) await byRequest(page, ids)
        for (const id of width === 390 ? [] : [birch, atlas]) {
          await page.goto(`/b/agents/${id}#agent-screen`)
          const toggle = card.getByRole('switch', { name: 'Browser' })
          await expect(toggle).not.toBeChecked()
          await toggle.click()
          await expect(toggle).toBeChecked()
        }
        if (width !== 390) {
          await card.getByRole('button', { name: /Say how it starts/ }).click()
          const window = page.getByRole('dialog', { name: 'How does the app start?' })
          await window.getByLabel('Command', { exact: true }).fill('node server.mjs')
          await window.getByLabel(/PostgreSQL/).check()
          await expect(window.getByLabel('The value that gets its address')).toHaveValue(
            'DATABASE_URL',
          )
          const password = window.getByLabel(/password/i)
          await password.fill(SCORE_PASSWORD)
          await shot(page, name('app'))
          await window.getByRole('button', { name: 'Save' }).click()
          await expect(card.getByRole('button', { name: /node server.mjs/ })).toBeVisible()
          await card.getByRole('button', { name: 'Before it starts Nothing' }).click()
          const list = page.getByRole('dialog', { name: 'Before the app starts' })
          await list.getByRole('button', { name: 'Add one before the app' }).click()
          const more = page.getByRole('dialog', { name: 'Add a command before the app starts' })
          await more.getByLabel('Command', { exact: true }).fill('node seed.mjs')
          await more.getByLabel(/Only with a new database/).check()
          await more.getByLabel(/password/i).fill(SCORE_PASSWORD)
          await shot(page, name('add-before'))
          await more.getByRole('button', { name: 'Add', exact: true }).click()
          await expect(list).toContainText('only with a new database')
          await shot(page, name('before'))
          await list.getByRole('button', { name: 'Close' }).click()
          await expect(card.getByRole('button', { name: /node seed.mjs/ })).toBeVisible()
        } else {
          await page.goto(`/b/agents/${atlas}#agent-screen`)
          await expect(card).toContainText('You can change this on a computer')
          await expect(card.getByRole('switch')).toHaveCount(0)
        }
        await card.scrollIntoViewIfNeeded()
        await noSideScroll(page)
        await shot(page, name('card'))
        await card.getByRole('link', { name: 'Open Atlas’s screen' }).click()
        await expect(page.getByText(/^Nobody works here now/)).toBeVisible()

        await page.goto(`/b?with=${atlas}`)
        await page
          .getByRole('combobox', { name: /^Message/ })
          .fill(`/goal Every page fits a phone. @${birch} looks after each round.`)
        await page.getByRole('button', { name: /^Send/ }).first().click()
        const goal = page.getByRole('region', { name: 'Goal', exact: true }).last()
        await goal.getByRole('button', { name: /^More/ }).click()
        await goal.getByRole('button', { name: /^Birch/ }).click()
        await goal.getByText('Browser', { exact: true }).click()
        await goal.getByRole('button', { name: /^Done when/ }).click()
        await goal.getByRole('button', { name: 'Add something to see' }).click()
        await goal.getByRole('textbox', { name: 'Something to be seen' }).fill('Every button fits.')
        await goal.getByRole('button', { name: 'Start', exact: true }).click()

        const met = page.getByRole('region', { name: 'Goal met' })
        await expect(met).toBeVisible({ timeout: 120_000 })
        await expect(met).toContainText('1 found, 1 repaired')
        const found = met.getByRole('button', { name: /The button “Send” is cut off/ })
        await found.click()
        await expect(met).toContainText('/orders/new, 390 px wide')
        const pictures = met.getByRole('img', { name: 'The page as the agent saw it' })
        await expect(pictures).toHaveCount(2)
        for (const picture of await pictures.all()) {
          await picture.scrollIntoViewIfNeeded()
          await expect
            .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
            .toBeGreaterThan(0)
        }
        await noSideScroll(page)
        await shot(page, name('found'))
        // The steps stay on the screen's page, and nothing works there any more.
        await page.goto(`/b/screen/${birch}`)
        await expect(page.getByText(/Looks at number 1 again/).first()).toBeAttached()
        await noSideScroll(page)
        await shot(page, name('steps'))
      },
      'codex',
    )
    await page.close()
  })
