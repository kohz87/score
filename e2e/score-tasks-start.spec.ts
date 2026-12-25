import { expect, test, type Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { makeWorker } from './score-worker.ts'

// When a task starts (decision 229): a time, other tasks, both or the person; started by the server with no page open.
test.use({ reducedMotion: 'reduce', actionTimeout: 10_000 })
test.setTimeout(120_000)

const web = { 'x-score-client': 'web' }
interface Task {
  id: string
  key: string
  hermesStatus: string
  runIds: string[]
}
async function make(page: Page, assignee: string, title: string, when: object): Promise<Task> {
  const data = { title, assignee, body: 'Look it through and write down what you find.', when }
  const response = await page.request.post('/api/tasks', { headers: web, data })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as Task
}
const read = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/tasks/${id}`)).json()) as Task
const cardOf = (page: Page, title: string) => page.getByRole('article', { name: title })
const details = (page: Page) => page.getByRole('dialog', { name: 'Task details' })
const within = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)

for (const [width, height] of [
  [390, 844],
  [1440, 900],
  [1920, 1080],
] as const)
  test(`a time and other tasks are chosen, said on the card and taken off, at ${width}`, async ({
    page,
    context,
  }, info) => {
    const shot = (name: string) =>
      page.screenshot({ path: info.outputPath(`${name}-${width}.png`) })
    await page.setViewportSize({ width, height })
    const agent = await makeWorker(page)
    const mark = agent.slice(-6)
    const first = await make(page, agent, `Gather the numbers ${mark}`, { kind: 'myself' })
    const second = await make(page, agent, `Ask the suppliers ${mark}`, { kind: 'myself' })
    const title = `Write the yearly report with every chapter, table and Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbauunterbeamte supplement ${mark}`
    await page.goto('/b/tasks')
    const other = await context.newPage()
    await other.setViewportSize({ width, height })
    await other.goto('/b/tasks')
    await page.getByRole('button', { name: 'New task' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.getByLabel('What needs doing').fill(title)
    await dialog.getByLabel('Who does it').selectOption(agent)
    await shot('new-task')
    await dialog.getByLabel('At a time').check()
    await dialog.getByRole('button', { name: 'Tomorrow 9:00' }).click()
    await expect(dialog.getByRole('status')).toContainText('Tomorrow 9:00')
    await dialog.getByRole('status').scrollIntoViewIfNeeded()
    await shot('new-task-time')
    await dialog.getByRole('button', { name: '+ Also wait for other tasks' }).click()
    for (const task of [first, second]) {
      await dialog.getByRole('searchbox', { name: 'Find a task' }).fill(task.key)
      await dialog.getByRole('checkbox', { name: new RegExp(`^${task.key} `) }).check()
    }
    const both = `After ${first.key} and ${second.key}, not before tomorrow 9:00`
    await expect(dialog.getByText(both)).toBeVisible()
    await expect(dialog.getByLabel('Also when one went wrong or still waits for your look')).toBeVisible() // prettier-ignore
    await dialog.getByText(both).scrollIntoViewIfNeeded()
    await shot('new-task-both')
    await within(page)
    await dialog.getByRole('button', { name: 'Create task' }).click()
    await expect(dialog).toHaveCount(0)

    // On both pages, with nothing loaded anew.
    for (const one of [page, other]) await expect(cardOf(one, title)).toContainText(both)
    // A new task opens its details; the board is behind them.
    await page.getByRole('button', { name: 'Close task details' }).click()
    await expect(details(page)).toHaveCount(0)
    // Beside the agent's name on one line, or left out where the column is narrow.
    const who = cardOf(page, `Gather the numbers ${mark}`).locator('.bold-tb-who')
    await expect(who).toContainText('You start it')
    const lines = await who.evaluate((one) => one.clientHeight / parseFloat(getComputedStyle(one).lineHeight)) // prettier-ignore
    expect(lines).toBeLessThan(1.5)
    await cardOf(page, title).scrollIntoViewIfNeeded()
    await shot('board')
    await within(page)

    await cardOf(page, title).getByRole('button', { name: title }).click()
    const section = details(page).getByRole('region', { name: 'When it starts' })
    await expect(section).toContainText(both)
    await expect(section).toContainText('Nobody has started')
    // The long word in the title is all there.
    const heading = details(page).getByRole('heading', { level: 2 })
    expect(await heading.evaluate((one) => one.scrollWidth - one.clientWidth)).toBeLessThanOrEqual(0) // prettier-ignore
    await heading.scrollIntoViewIfNeeded()
    await shot('details-title')
    await section.scrollIntoViewIfNeeded()
    await shot('details')
    await section.getByRole('button', { name: 'Change time…' }).click()
    const form = details(page).getByRole('form', { name: 'When it starts' })
    await form.getByLabel('Time', { exact: true }).fill('10:30')
    await form.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded()
    await shot('details-change')
    await within(page)
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(section).toContainText('tomorrow 10:30')
    await expect(cardOf(other, title)).toContainText('tomorrow 10:30')
    await section.getByRole('button', { name: 'Take the time off' }).click()
    const tasks = `After ${first.key} and ${second.key}`
    await expect(section).not.toContainText('10:30')
    await expect(cardOf(other, title)).toContainText(tasks)
    await expect(cardOf(other, title)).not.toContainText('10:30')
    await section.getByRole('button', { name: 'Start now' }).click()
    await expect(section).toHaveCount(0)
    const id = (await cardOf(other, title).getAttribute('data-task-card'))!
    await expect.poll(async () => (await read(page, id)).runIds.length).toBe(1)
    await other.close()
  })

test('the server starts a task at its time with every page closed, and only once', async ({
  page,
  context,
}) => {
  const agent = await makeWorker(page)
  const at = new Date(Date.now() + 4_000).toISOString()
  const { id } = await make(page, agent, `Water the plants ${agent.slice(-6)}`, {
    ...{ kind: 'wait', at, timezone: 'UTC' },
  })
  expect((await read(page, id)).runIds).toHaveLength(0)
  const { request } = context
  await page.close()
  const runs = async () =>
    ((await (await request.get(`/api/tasks/${id}`)).json()) as Task).runIds.length
  await expect.poll(runs, { timeout: 60_000 }).toBe(1)
  expect(Date.now()).toBeGreaterThanOrEqual(Date.parse(at))
})

test('a time that passed long ago asks in Needs you, and starts there', async ({ page }, info) => {
  const agent = await makeWorker(page)
  const title = `Order the paper ${agent.slice(-6)}`
  const { id } = await make(page, agent, title, {
    ...{ kind: 'wait', at: new Date(Date.now() + 86_400_000).toISOString(), timezone: 'UTC' },
  })
  // As if Score had been off for a day: only the clock of the throwaway server's own database is wound back.
  const db = new DatabaseSync(join(process.env.SCORE_E2E_HOME!, 'score-agent-home', 'score.db'))
  db.exec('PRAGMA busy_timeout = 5000')
  const passed = new Date(Date.now() - 20 * 3_600_000).toISOString()
  db.prepare('UPDATE score_tasks SET start_at = ? WHERE id = ?').run(passed, id)
  db.close()
  await expect
    .poll(async () => (await read(page, id)).hermesStatus, { timeout: 60_000 })
    .toBe('blocked')
  expect((await read(page, id)).runIds).toHaveLength(0)
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(`/b/tasks/${id}`)
    const asks = details(page).locator('.bold-tb-needs-block')
    await expect(asks).toContainText(/It was due .+Start now\?/)
    await page.screenshot({ path: info.outputPath(`late-${width}.png`) })
    await within(page)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/b/tasks')
  await expect(cardOf(page, title)).toContainText(/It was due .+Start now\?/)
  await page.screenshot({ path: info.outputPath('late-board-1440.png') })
  // The card's button opens the whole text first; nothing starts before it can be read (RT.U5-6).
  await cardOf(page, title)
    .getByRole('button', { name: `Start now: ${title}` })
    .click()
  expect((await read(page, id)).runIds).toHaveLength(0)
  const asks = details(page).locator('.bold-tb-needs-block')
  await asks.getByRole('button', { name: 'Start now' }).click()
  await expect.poll(async () => (await read(page, id)).runIds.length).toBe(1)
})

test('an agent that works only while it is watched says so before anything is saved', async ({
  page,
}, info) => {
  const agent = await makeWorker(page)
  const other = await makeWorker(page)
  const mark = other.slice(-6)
  const at = new Date(Date.now() + 86_400_000).toISOString()
  const first = await make(page, other, `Fetch the list ${mark}`, { kind: 'wait', at })
  const second = await make(page, other, `Sort the list ${mark}`, { kind: 'wait', after: [first.id] }) // prettier-ignore
  // No coding agent takes a task of the board in fake mode yet, so its row is made up here; the server's own refusal has
  // its test in apps/server/test/engines/task-start.test.ts.
  await page.route('**/api/coding-agents', async (route) => {
    const row = {
      ...{ id: agent, name: 'Worker', role: '', instructions: '', instructionsEtag: 'one' },
      ...{
        runtime: 'claude-code',
        workspace: '/tmp',
        permission: 'read-only',
        model: null,
        quota: '',
      },
      ...{ style: { color: '#19C39A', shape: 'hexagon' }, quotaFloorPercent: 0, heldGroups: [] },
      ...{ cli: { state: 'ready', version: null, testedVersions: [], problem: null } },
      ...{ maySchedule: false, createdAt: new Date().toISOString() },
    }
    await route.fulfill({ json: { items: [row] } })
  })
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto('/b/tasks')
    await page.getByRole('button', { name: 'New task' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.getByLabel('What needs doing').fill('Check the links')
    await dialog.getByLabel('Who does it').selectOption(agent)
    await dialog.getByLabel('At a time').check()
    const says = dialog.getByRole('alert')
    await expect(says).toContainText('May work on schedules')
    await expect(says.getByRole('link')).toHaveAttribute('href', /#agent-safety$/)
    await expect(dialog.getByRole('button', { name: 'Create task' })).toBeDisabled()
    await says.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`unwatched-${width}.png`) })
    // The same behind a task that begins by itself, here two tasks away.
    await dialog.getByLabel('After other tasks').check()
    await expect(says).toHaveCount(0)
    await dialog.getByRole('searchbox', { name: 'Find a task' }).fill(second.key)
    await dialog.getByRole('checkbox', { name: new RegExp(`^${second.key} `) }).check()
    await expect(says).toContainText(`can’t go on after ${first.key}, which starts by itself.`)
    await expect(dialog.getByRole('button', { name: 'Create task' })).toBeDisabled()
    await says.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`unwatched-chain-${width}.png`) })
    await within(page)
  }
})
