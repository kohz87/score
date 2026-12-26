import { expect, test, type Page } from '@playwright/test'
import { makeWorker } from './score-worker.ts'

// Tasks that Score keeps, done by its own agents, in fake mode (RT.R5-7): `[fake:…]` words choose what the made-up model does
// (apps/server/src/runtimes/score/fake-task-tools.ts and fake-tools.ts).
test.use({ reducedMotion: 'reduce', actionTimeout: 10_000 })

const web = { 'x-score-client': 'web' }
async function post<T>(page: Page, url: string, data: object): Promise<T> {
  const response = await page.request.post(url, { headers: web, data })
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true)
  return (await response.json()) as T
}
/** Lets the agent use Score's own tools, or it can't say itself that a task is done. */
const giveTools = async (page: Page, id: string) => {
  const data = { enabled: true, writesEnabled: true }
  const response = await page.request.put(`/api/agents/${id}/mcp`, { headers: web, data })
  expect(response.ok(), await response.text()).toBe(true)
}
interface Task {
  hermesStatus: string
  note: string | null
  runIds: string[]
}
const read = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/tasks/${id}`)).json()) as Task
const reaches = (page: Page, id: string, status: string) =>
  expect.poll(async () => (await read(page, id)).hermesStatus, { timeout: 30_000 }).toBe(status)
const make = (page: Page, assignee: string, title: string, over: object = {}) =>
  post<{ id: string }>(page, '/api/tasks', { title, assignee, body: '[fake:task finish]', ...over })
const act = (page: Page, id: string, action: string) =>
  post(page, `/api/tasks/${id}/actions`, { action })

for (const width of [1280, 390])
  test(`a new task runs, asks with a card and ends, at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 844 })
    const agent = await makeWorker(page)
    const title = `Clean up ${agent.slice(-6)}`
    await page.goto('/b/tasks')
    await page.getByRole('button', { name: 'New task' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.getByLabel('What needs doing').fill(title)
    await dialog.getByLabel('Details (optional)').fill('[fake:dangerous]')
    await dialog.getByLabel('Who does it').selectOption(agent)
    const made = page.waitForResponse(
      (response) => response.url().endsWith('/api/tasks') && response.request().method() === 'POST',
    )
    await dialog.getByRole('button', { name: 'Create task' }).click()
    const { id } = (await (await made).json()) as { id: string }
    expect(id).toMatch(/^st_/)
    // The card stands in the chat the task is done in.
    await expect.poll(async () => (await read(page, id)).runIds.length).toBe(1)
    await page.goto(`/b?with=${agent}`)
    const card = page.locator('[data-protected]').filter({ hasText: 'rm -rf build' }).first()
    await expect(card).toBeVisible({ timeout: 30_000 })
    await card.getByRole('button', { name: 'Approve', exact: true }).click()
    // It never says how it went, so the person looks.
    await reaches(page, id, 'blocked')
    await page.goto('/b/tasks')
    const place = (name: string) => page.getByRole('region', { name, exact: true })
    const finished = place('Needs you').getByRole('article', { name: title })
    await finished.getByRole('button', { name: `Ask for a change: ${title}` }).click()
    const asks = page.locator('.bold-tb-needs-block')
    await expect(asks).toContainText('nobody said whether it is done')
    const [first] = (await read(page, id)).runIds
    // Sent back once, it is worked on again in a new run, which asks the same thing first, and comes back.
    await asks.getByLabel(/^What should change/).fill('Say it shorter.')
    await asks.getByRole('button', { name: 'Ask for a change' }).click()
    await expect(asks).toContainText('rm -rf build', { timeout: 30_000 })
    expect((await read(page, id)).runIds[0]).not.toBe(first)
    await asks.getByRole('button', { name: 'Allow', exact: true }).click()
    await reaches(page, id, 'blocked')
    await page.goto('/b/tasks')
    await finished.getByRole('button', { name: `Looks good: ${title}` }).click()
    await reaches(page, id, 'done')
    await page.goto('/b/tasks')
    await expect(place('Done').getByRole('article', { name: title })).toBeVisible()
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(await wide()).toBeLessThanOrEqual(0)
  })

test('three tasks of two agents follow each other by themselves; a check that was asked for holds the next one', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const [one, two] = [await makeWorker(page), await makeWorker(page)]
  for (const id of [one, two]) await giveTools(page, id)
  const first = await make(page, one, 'First')
  const second = await make(page, two, 'Second', { dependsOn: [first.id], check: true })
  const third = await make(page, one, 'Third', { dependsOn: [second.id] })
  // All three are wanted; only the first may begin.
  for (const { id } of [third, second, first]) await act(page, id, 'start')
  await reaches(page, first.id, 'done')
  await reaches(page, second.id, 'review')
  expect((await read(page, third.id)).runIds).toEqual([])
  await page.goto('/b/tasks')
  await page.getByRole('button', { name: 'Looks good: Second' }).click()
  await reaches(page, third.id, 'done')
  for (const { id } of [first, second, third])
    expect(await read(page, id)).toMatchObject({ note: 'The work is done.' })
  // Nothing to press: the result stands first, and the quiet mark goes once it was opened.
  const card = page.getByRole('article', { name: 'Third', exact: true })
  await expect(card).toContainText('New result')
  await card.getByRole('button', { name: /Third$/ }).click()
  await expect(page.getByRole('region', { name: 'Result' })).toContainText('The work is done.')
  await expect(card).not.toContainText('New result')
})

test('Pause holds an agent’s next task and Resume lets it go', async ({ page }) => {
  test.setTimeout(90_000)
  const agent = await makeWorker(page)
  await giveTools(page, agent)
  const first = await make(page, agent, 'First', { body: 'Say hello' })
  const next = await make(page, agent, 'Next', { dependsOn: [first.id] })
  await act(page, next.id, 'start')
  await page.goto(`/b/agents/${agent}`)
  await page.getByRole('button', { name: /^Pause Worker/ }).click()
  await expect(page.getByRole('button', { name: /^Resume Worker/ })).toBeVisible()
  // What it waits for is done now, but its agent is paused.
  await act(page, first.id, 'complete')
  expect((await read(page, next.id)).runIds).toEqual([])
  await page.getByRole('button', { name: /^Resume Worker/ }).click()
  await reaches(page, next.id, 'done')
})
