import { expect, test, type Page } from '@playwright/test'
import { box, open, search } from './home-samples.ts'

// RT.U5-1, step C: looking around and the morning brief on the server as it runs. It is switched on with the mouse, words from
// outside are read before they are used with the keyboard, and a finger finds everything on a phone.

test.describe.configure({ mode: 'serial' })

const headers = { 'x-score-client': 'web' }
async function ask(page: Page, method: 'post' | 'put', url: string, data: object) {
  const response = await page.request[method](url, {
    ...{ data, headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() } },
  })
  expect(response.ok(), await response.text()).toBe(true)
}
const now = (page: Page, what: 'look' | 'brief') => ask(page, 'post', '/api/fake/looking', { what })
/** Only these tasks are open afterwards: what a look finds is known. */
async function tasksAre(page: Page, titles: string[]) {
  const { columns } = (await (await page.request.get('/api/tasks')).json()) as {
    columns: Record<string, { id: string }[]>
  }
  for (const { id } of Object.values(columns).flat())
    await page.request.post(`/api/tasks/${id}/actions`, {
      ...{ headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() } },
      data: { action: 'archive' },
    })
  for (const title of titles) await ask(page, 'post', '/api/tasks', { title })
}
const brief = (page: Page) => page.locator('.bold-brief')
const row = (page: Page, title: string) =>
  brief(page).getByRole('listitem', { name: `Have a look at ${title}` })
const card = (page: Page, name: string) => page.getByRole('region', { name })
const inside = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('with the mouse: switched on after what it will do is said; the brief stands on Home, and a press does what it says', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/settings/rules')
  // Just started, this server is still making its agents.
  const choose = { headers, data: { agentId: 'lead' } }
  await expect
    .poll(async () => (await page.request.put('/api/home/main', choose)).ok(), { timeout: 30_000 })
    .toBe(true)
  await tasksAre(page, ['Slow search', 'Queue page', 'Release list'])
  await page.reload()
  const look = card(page, 'Look around by itself')
  await look.getByRole('checkbox').click()
  await expect(look).toContainText('every hour between 08:00 and 20:00, for at most $0.50 a day.')
  await look.getByRole('button', { name: 'Notes', exact: true }).click()
  await look.getByRole('button', { name: 'Files in its folder' }).click()
  await look.getByRole('button', { name: 'Turn on' }).click()
  // One question to this made-up model can cost more than that: Score says so, and nothing is on.
  await expect(look.getByRole('alert')).toContainText('more than your limit')
  await look.getByLabel('At most a day').selectOption({ label: '$2.00' })
  await look.getByRole('button', { name: 'Turn on' }).click()
  await expect(look).toContainText('$0.00 used today')
  await card(page, 'Morning brief').getByRole('checkbox').click()
  await expect(card(page, 'Morning brief').getByLabel('Time')).toHaveValue('08:00')
  await now(page, 'look')
  await now(page, 'brief')
  await expect(look).toContainText('$0.01 used today')

  await page.goto('/b/home')
  await expect(page.getByText('looked around just now')).toBeVisible()
  await expect(brief(page).getByRole('heading', { name: 'Good morning' })).toBeInViewport()
  // The newest first: the first is given away, the second becomes a task, the third a note.
  await row(page, 'Release list').getByRole('button', { name: 'Give to' }).click()
  const given = brief(page).getByText(/^Given to /)
  await expect(given).toBeVisible()
  await row(page, 'Slow search').getByRole('button', { name: 'Not now' }).click()
  await expect(brief(page).getByText('stays away until its source changes')).toBeVisible()
  // A task of the samples that can't be put away may have one too.
  const left = await brief(page).locator('.bold-suggestion').count()
  await brief(page).getByRole('button', { name: /^Fold/ }).click()
  await expect(brief(page)).toContainText(`${left} suggestion`)
  await page.reload()
  await expect(brief(page)).toContainText(`${left} suggestion`)
  await brief(page)
    .getByRole('button', { name: /^Open: Your brief/ })
    .click()
  await expect(row(page, 'Queue page')).toBeVisible()
  await expect(row(page, 'Release list')).toHaveCount(0)
  // What was put away isn't suggested again, nor what stands there.
  await now(page, 'look')
  await page.reload()
  await expect(row(page, 'Queue page')).toHaveCount(1)
  await expect(row(page, 'Slow search')).toHaveCount(0)
  await page.context().close()
})

test('with the keyboard: a suggestion made of words from outside shows its whole text before it is used', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home')
  await search(page)
  await tasksAre(page, [])
  await box(page).fill('[fake:give reviewer Tide tables | "Collect six of them."]')
  await page.keyboard.press('Enter')
  await expect(page.locator('.bold-home-ask', { hasText: 'Tide tables' })).toBeVisible({
    timeout: 30_000,
  })
  await now(page, 'look')
  const tide = row(page, 'Tide tables')
  const press = tide.getByRole('button', { name: /^(Give to|Make this|Write this|Send to)/ })
  const sent: unknown[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/home/suggestions/')) sent.push(request.postDataJSON())
  })
  await press.focus()
  await page.keyboard.press('Enter')
  await expect(tide).toContainText('This holds words from the web, mail or other people.')
  await expect(tide.getByLabel('All that is used')).toContainText('Tide tables')
  await expect(press).toBeFocused()
  expect(sent).toEqual([])
  await page.keyboard.press('Enter')
  await expect(brief(page).locator('[data-settled]')).toBeFocused()
  expect(sent).toEqual([{ do: 'go', seen: expect.stringMatching(/^[0-9a-f]{64}$/) }])
  await page.context().close()
})

test('with a finger: the brief and its settings fit a phone; switched off, it stops', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home', true)
  await tasksAre(page, ['Harbour lights'])
  await now(page, 'look')
  const one = row(page, 'Harbour lights')
  await expect(one).toBeVisible()
  for (const button of await one.getByRole('button').all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await one.getByRole('button', { name: 'Read it' }).tap()
  await expect(one.getByLabel('All that is used')).toContainText('Harbour lights')
  expect(await inside(page)).toBe(true)
  await one.getByRole('button', { name: 'Not now' }).tap()
  await expect(one).toHaveCount(0)

  await page.getByRole('link', { name: 'What it may do' }).tap()
  const look = card(page, 'Look around by itself')
  await look.getByLabel('How often').selectOption('6')
  await expect(look).toContainText('Saved.')
  for (const field of ['How often', 'From', 'Until', 'At most a day', 'Model'])
    expect((await look.getByLabel(field, { exact: true }).last().boundingBox())!.height).toBeGreaterThanOrEqual(44) // prettier-ignore
  expect(await inside(page)).toBe(true)
  await look.getByRole('checkbox').tap()
  await expect(look.getByLabel('At most a day')).toHaveCount(0)
  await page.reload()
  await expect(look.getByRole('checkbox')).not.toBeChecked()
  await card(page, 'Morning brief').getByRole('checkbox').first().tap()
  await expect(card(page, 'Morning brief').getByLabel('Time')).toHaveCount(0)
  await ask(page, 'put', '/api/home/main', { agentId: null })
  await expect(look).toHaveCount(0)
  await page.context().close()
})
