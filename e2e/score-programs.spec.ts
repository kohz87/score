import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { pair } from './pair.ts'
import { pressReady } from './press-ready.ts'
import { SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Connectors that are programs on this computer (RT.R3-11), in fake mode: the server and its storage are the real ones, and
// nothing is copied, fetched or started.
test.describe.configure({ mode: 'serial' })
const out = process.env.SCORE_CONNECTORS_OUT
let page: Page

test.beforeAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL!,
    reducedMotion: 'reduce',
  })
  page = await context.newPage()
  await pair(page, 'score-agent')
  await setScorePassword(page)
})
test.afterAll(async () => {
  for (const id of ['notes', 'my-server'])
    await page.request.delete(`/api/mcp-servers/${id}`, { headers: { 'x-score-client': 'web' } })
  await page.context().close()
})

/** The bell's card for it leads to its page, and has no other button. */
async function throughTheBell() {
  await page.goto('/b/tasks')
  await page
    .getByRole('button', { name: /^Needs you, / })
    .first()
    .click()
  const card = page.getByRole('article', { name: 'Needs you: Notes waits for your approval' })
  await expect(card).toBeVisible()
  await expect(card.getByRole('button')).toHaveCount(0)
  await pictures('8-bell')
  // Where another request just was, a press doesn't count for half a second.
  await pressReady(card.getByRole('link', { name: 'Open the connector' }))
  await card.getByRole('link', { name: 'Open the connector' }).click()
  await expect(page).toHaveURL(/connectors\?connector=notes/)
}

async function pictures(name: string) {
  for (const colorScheme of ['dark', 'light'] as const)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('[data-ui="bold"]').first()).toHaveAttribute(
        'data-look',
        colorScheme,
      )
      const wide = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(wide, `${name} ${width}`).toBeLessThanOrEqual(width)
      if (out)
        await page.screenshot({
          path: join(out, `${name}-${width}-${colorScheme}.png`),
          fullPage: true,
        })
    }
  await page.setViewportSize({ width: 1440, height: 900 })
}
async function openForm() {
  await page.goto('/b/connectors')
  await page.getByRole('button', { name: 'Add your own' }).click()
  await page.getByRole('button', { name: 'A program on this computer', exact: true }).click()
  return page.getByRole('form', { name: 'Add a program' })
}
const approval = () => page.getByRole('form', { name: /^Approve / })

test('npx: add, fetch, approve; its tools are there and ask first', async () => {
  const form = await openForm()
  await form.getByLabel('Name', { exact: true }).fill('Notes')
  await form.getByLabel('Command').fill('npx')
  await form.getByLabel('Arguments, one on each line').fill('-y\n@example/notes@latest')
  await form.getByRole('button', { name: 'Add a variable' }).click()
  await form.getByLabel('Name of variable 1').fill('NOTES_TOKEN')
  await form.getByLabel('Value of variable 1').fill('made-up-value-1')
  await form.getByRole('button', { name: 'Add a folder' }).click()
  await form.getByLabel('Folder 1', { exact: true }).fill('/srv/notes')
  await form.getByLabel('Security password').fill(SCORE_PASSWORD)
  await form.getByRole('button', { name: 'Add program' }).click()
  await expect(form.getByRole('alert')).toContainText('Fix the version')
  await pictures('1-form')
  await form.getByLabel('Arguments, one on each line').fill('-y\n@example/notes@2.1.0')
  await form.getByLabel('Value of variable 1').fill('made-up-value-1')
  await form.getByLabel('Security password').fill(SCORE_PASSWORD)
  await form.getByRole('button', { name: 'Add program' }).click()
  await expect(page.getByText('Its code isn’t here yet.')).toBeVisible()
  await expect(approval()).toHaveCount(0)
  await pictures('2-fetch')
  await page.getByRole('button', { name: 'Fetch from npm' }).click()
  await expect(approval()).toBeVisible()
  await pictures('3-approve')
  await approval().getByLabel('Security password').fill(SCORE_PASSWORD)
  await approval().getByRole('button', { name: 'Approve and start' }).click()
  await expect(page.getByText('It answered. 2 tools.')).toBeVisible()
  await expect(page.getByText('Approved and running.')).toBeVisible()
  await expect(page.getByText('list_notes')).toBeVisible()
  await page.getByText('What it wrote beside its answers').click()
  await pictures('4-running')
})

test('a change asks again, and nothing can be tested before the yes', async () => {
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const form = page.getByRole('form', { name: 'Change Notes' })
  await form.getByLabel('The internet, but not this computer or your own network').check()
  await form.getByLabel('Security password').fill(SCORE_PASSWORD)
  await pictures('5-change')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(approval()).toBeVisible()
  // The same command, arguments and code: its folder is still its own.
  await expect(approval().getByLabel('Keep what it stored')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Test', exact: true })).toBeDisabled()
  await page.goto('/b/connectors')
  await expect(page.getByRole('button', { name: /Notes.*Waits for your approval/ })).toBeVisible()
  await pictures('6-list')
  await throughTheBell()
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await form.getByLabel('Arguments, one on each line').fill('-y\n@example/notes@2.2.0')
  await form.getByLabel('Security password').fill(SCORE_PASSWORD)
  await form.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Fetch from npm' }).click()
  await approval().getByLabel('Keep what it stored').check()
  await pictures('9-keep')
  await approval().getByLabel('Security password').fill(SCORE_PASSWORD)
  await approval().getByRole('button', { name: 'Approve and start' }).click()
  await expect(page.getByText('Approved and running.')).toBeVisible()
})

test('on a phone each of two choices has a row of its own', async () => {
  await openForm()
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['Which agents it is for', 'What it is']) {
    const group = page.getByRole('group', { name })
    const box = (await group.boundingBox())!
    for (const button of await group.getByRole('button').all())
      expect((await button.boundingBox())!.width).toBeCloseTo(box.width - 8, 0)
    const round = await group.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius))
    expect(round).toBeLessThan(box.height / 3)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
})

test('a file of code in a folder an agent can change is refused with what to do', async () => {
  const form = await openForm()
  await form.getByLabel('Name', { exact: true }).fill('My server')
  await form.getByLabel('Command').fill('node')
  await form.getByLabel('Arguments, one on each line').fill('/srv/work/server.mjs')
  await form.getByRole('button', { name: 'Add a folder' }).click()
  await form.getByLabel('Folder 1', { exact: true }).fill('/srv/work')
  await form.getByLabel('Security password').fill(SCORE_PASSWORD)
  await form.getByRole('button', { name: 'Add program' }).click()
  await expect(form.getByRole('alert')).toContainText('Enter the folder it is in as “Folder with')
})

test('a folder with a program: Score runs a copy; removing it takes the copy along', async () => {
  const form = await openForm()
  await form.getByLabel('Name', { exact: true }).fill('My server')
  await form.getByLabel('Command').fill('node')
  await form.getByLabel('Arguments, one on each line').fill('server.mjs')
  await form.getByLabel(/^Folder with the program/).fill('/srv/my-server')
  await form.getByLabel('Security password').fill(SCORE_PASSWORD)
  await form.getByRole('button', { name: 'Add program' }).click()
  await expect(page.getByText('A copy of /srv/my-server')).toBeVisible()
  await pictures('7-copy')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  const confirm = page.getByRole('group', { name: 'Remove My server' })
  await expect(confirm).toContainText('its code and the folder it kept things in')
  await confirm.getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByRole('button', { name: /My server/ })).toHaveCount(0)
})
