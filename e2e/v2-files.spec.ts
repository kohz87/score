import { expect, test, type Page } from '@playwright/test'
import { roomJobs } from './bold-needs-you-helpers.ts'
import { openBoldRoomWith } from './bold-room-fixtures.ts'
import { back, full, panel } from './v2-panel-helpers.ts'

// RT.U1-18: Results of the whole chat, and Files, the tree of what its agents made. The folders are fixtures; the rules of
// the folder routes have their own tests (apps/server/test/http/chat-results.test.ts, workspace.test.ts).

const at = '2026-10-24T10:20:00.000Z'
const made = (path: string, source: 'handed' | 'written') => ({
  ...{ key: `file:builder/${path}`, source, agentId: 'builder', name: path.split('/').at(-1) },
  ...{ target: { kind: 'workspace', path }, size: null, at },
  draftId: source === 'handed' ? `draft:m1:${path}` : null,
})
const site = {
  ...{ jobId: 'job-notes', title: 'A small site', isDefault: false, at, more: false, outside: 0 },
  files: [
    made('site/index.html', 'handed'),
    made('site/README.md', 'written'),
    made('site/data/stops.csv', 'written'),
    made('site/old.html', 'written'),
  ],
}
const entry = (name: string, kind = 'file') => ({
  ...{ name, kind, size: 120, mtime: at, hidden: false },
})
const folders: Record<string, object[]> = {
  '': [entry('site', 'dir'), entry('notes.md')],
  site: [entry('data', 'dir'), entry('index.html'), entry('README.md')],
  'site/data': [entry('stops.csv')],
}

/** The room with jobs of which only an older one made files; `chat.jobs` may change while the page is open. */
async function openChat(page: Page, chat: { jobs: object[] }, address = '/b?job=job-activity') {
  await openBoldRoomWith(
    page,
    { jobs: roomJobs(), exchanges: [], approvals: [] },
    async (frame) => {
      await frame.route('**/api/rooms/team-room/results**', (route) =>
        route.fulfill({ json: { asOfSeq: 1, jobs: chat.jobs, nextCursor: null } }),
      )
      await frame.route('**/api/jobs/*/results', (route) =>
        route.fulfill({ json: { asOfSeq: 1, items: [], screens: [] } }),
      )
      await frame.route('**/api/agents/builder/workspace/tree**', (route) => {
        const path = new URL(route.request().url()).searchParams.get('path') ?? ''
        return route.fulfill({ json: { entries: folders[path] ?? [] } })
      })
      await frame.route('**/api/agents/builder/workspace/file**', (route) => {
        const gone = route.request().url().includes('old.html')
        return gone
          ? route.fulfill({
              status: 404,
              json: { error: { code: 'not_found', message: 'That file isn’t there.' } },
            })
          : route.fulfill({
              headers: { etag: '"1"', 'content-type': 'text/plain; charset=utf-8' },
              body: '# Harbour walk\n\nA page and a map.',
            })
      })
    },
  )
  // The room's fixtures answer the stream with nothing; here it is the server's own.
  await page.route('**/api/stream**', (route) => route.continue())
  await page.goto(address)
}
const tab = (page: Page, name: string) => panel(page).getByRole('tab', { name })
const row = (page: Page, name: string | RegExp) =>
  panel(page).getByRole('treeitem', { name, exact: true })

test('Results shows what the chat’s earlier jobs made, and opening one leaves the chat where it is', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openChat(page, { jobs: [site] })
  await tab(page, 'Results').click()
  const earlier = panel(page).getByRole('region', { name: 'Earlier in this chat' })
  await expect(earlier.getByRole('heading', { name: 'A small site' })).toBeVisible()
  await expect(panel(page).getByText('Nothing made')).toHaveCount(0)
  const card = earlier.getByRole('link', { name: /index\.html/ })
  await expect(card).toHaveAttribute('data-kind', 'page')
  await expect(earlier.getByRole('link', { name: /old\.html.*no longer there/ })).toHaveAttribute(
    'data-kind',
    'gone',
  )
  await card.click()
  await expect(page).toHaveURL(/job=job-activity/)
  await expect(page).toHaveURL(/of=job-notes/)
  await panel(page).getByRole('button', { name: 'All results' }).click()
  await expect(earlier).toBeVisible()
  await expect(page).not.toHaveURL(/of=/)
})

test('a chat with nothing says so, and a file handed over while it is open comes by itself', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // The page's own stream connection is kept, so the test can send an event the way the server does.
  await page.addInitScript(() => {
    const Real = window.EventSource
    window.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        Object.assign(window, { stream: this })
      }
    }
  })
  const chat: { jobs: object[] } = { jobs: [] }
  await openChat(page, chat)
  await tab(page, 'Results').click()
  await expect(panel(page).getByText('Nothing made in this chat yet')).toBeVisible()
  await tab(page, 'Files').click()
  await expect(panel(page).getByText('Nothing made in this chat yet')).toBeVisible()
  chat.jobs = [site]
  await page.evaluate((data) => {
    const seq = 1_000_000
    const event = { seq, ts: new Date().toISOString(), type: 'job.upserted', data }
    const init = { data: JSON.stringify(event), lastEventId: String(seq) }
    ;(window as unknown as { stream: EventSource }).stream.dispatchEvent(
      new MessageEvent('job.upserted', init),
    )
  }, roomJobs()[2])
  const card = row(page, 'A small site')
  await expect(card).toBeVisible({ timeout: 10_000 })
  await tab(page, 'Results').click()
  await expect(panel(page).getByRole('heading', { name: 'A small site' })).toBeVisible()
})

test('Files is a tree by keys and by hand; back from a file is the same place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openChat(page, { jobs: [site] })
  await tab(page, 'Files').click()
  await expect(panel(page).getByRole('tree', { name: 'Files of this chat' })).toBeVisible()
  await expect(row(page, /old\.html/)).toContainText('no longer there')
  await expect(row(page, /stops\.csv/)).toContainText('builder · 120 B')

  await row(page, 'A small site').focus()
  await page.keyboard.press('ArrowRight')
  await expect(row(page, 'site')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await expect(row(page, 'data')).toHaveAttribute('aria-expanded', 'false')
  await expect(row(page, /stops\.csv/)).toHaveCount(0)
  await page.keyboard.press('End')
  await expect(row(page, /README\.md/)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('heading', { name: 'Harbour walk' })).toBeVisible()

  await panel(page).getByRole('button', { name: 'All files' }).click()
  await expect(row(page, 'data')).toHaveAttribute('aria-expanded', 'false')
  await expect(row(page, /README\.md/)).toBeFocused()
  const crumbs = panel(page).getByRole('navigation', { name: 'Location' })
  await expect(crumbs).toContainText('A small site')

  await panel(page).getByLabel('Filter by name').fill('stops')
  await expect(panel(page).getByRole('treeitem')).toHaveCount(4)
  await panel(page).getByLabel('Filter by name').fill('')
  await panel(page).getByLabel('Whose files').selectOption('agent:builder')
  await expect(row(page, /notes\.md/)).toBeVisible()
  await row(page, 'site').click()
  await expect(row(page, /index\.html/)).toBeVisible()
  // For looking only.
  await expect(panel(page).getByRole('button', { name: /delete|rename|new file/i })).toHaveCount(0)
})

test('full screen has the tree beside the file; one that is gone says so there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openChat(page, { jobs: [site] })
  await tab(page, 'Files').click()
  await full(page).click()
  await expect(panel(page).getByText('Pick a file to see it here.')).toBeVisible()
  await row(page, /README\.md/).click()
  await expect(panel(page).getByRole('heading', { name: 'Harbour walk' })).toBeVisible()
  await expect(row(page, /README\.md/)).toHaveAttribute('aria-selected', 'true')
  await row(page, /old\.html/).click()
  await expect(panel(page).getByTestId('panel-file')).toContainText(/isn’t there|no longer/i)
  await expect(row(page, /old\.html/)).toHaveAttribute('aria-selected', 'true')
  await back(page).click()
})

for (const width of [380, 402, 422, 438])
  test(`a panel ${width}px wide shows every tab whole, a file open too`, async ({ page }) => {
    await page.addInitScript((w) => localStorage.setItem('score.panel.width', String(w)), width)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openChat(page, { jobs: [site] })
    await tab(page, 'Files').click()
    await row(page, /README\.md/).click()
    await expect(panel(page).getByRole('tab')).toHaveCount(5)
    expect(Math.round((await panel(page).boundingBox())!.width)).toBeLessThanOrEqual(width + 1)
    const hidden = await panel(page)
      .getByRole('tablist')
      .evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(hidden).toBeLessThanOrEqual(0)
  })

test('on a phone the tree is the sheet, then the file, then the tree again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openChat(page, { jobs: [site] })
  await page.getByRole('button', { name: 'Results', exact: true }).click()
  await tab(page, 'Files').click()
  const readme = row(page, /README\.md/)
  await readme.click()
  await expect(panel(page).getByRole('heading', { name: 'Harbour walk' })).toBeVisible()
  await expect(panel(page).getByRole('tree')).toHaveCount(0)
  await panel(page).getByRole('button', { name: 'All files' }).click()
  await expect(readme).toBeVisible()
  expect((await readme.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(wide).toBeLessThanOrEqual(0)
})
