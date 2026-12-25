import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { holdLockPerTest } from './locks.ts'
import { pair } from './pair.ts'

// PLAN 11.9c, RT.U1-6: the Reports page (was Settings › Usage), at desktop and phone widths, with its range, table and motion.
// It names every agent, so no other spec may have one of its own on the team meanwhile.
holdLockPerTest('roster')

async function openUsage(page: Page) {
  await pair(page)
  await page.goto('/b/reports')
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Usage in numbers' })).toBeVisible()
}

const csvLink = (page: Page) => page.getByRole('menuitem', { name: 'Download CSV' })
/** The ⋯ menu beside the ranges: Custom range, Journey and the CSV. */
async function openMenu(page: Page) {
  if (!(await page.getByRole('menu').isVisible()))
    await page.getByRole('button', { name: 'More actions' }).click()
}

const TEAM = ['builder', 'designer', 'lead', 'reviewer']
/**
 * Everyone who stands in "By agent", by name, once the highest cost is first and nobody without one is above an amount. Who
 * that is moves with the date: the fake month is made from the day, and a week of it may have no work of someone.
 */
async function byCost(spend: Locator): Promise<string[] | string> {
  const costs = (await spend.locator('.usage-spend-value').allTextContents()).map((text) =>
    Number(/^\$([\d.]+)/.exec(text)?.[1] ?? -1),
  )
  if (costs.some((cost, at) => at > 0 && cost > costs[at - 1]!)) return `not by cost: ${costs}`
  if (!(costs[0]! > 0)) return `nobody has a cost: ${costs}`
  return (await spend.locator('.usage-spend-name').allTextContents()).sort()
}

// S5-1: the costs of 24 and 25 December 2026, and of a week in which `lead` had no work.
for (const [day, order] of [
  ['24 December', { builder: 11.4, designer: 5.8, reviewer: 5.7, lead: 2.6 }],
  ['25 December', { builder: 9.5, reviewer: 5.7, designer: 4.6, lead: 3.25 }],
  ['a week without work of lead', { designer: 6.9, reviewer: 4.9, builder: 1.95, lead: null }],
] as const)
  test(`By agent has the highest cost first with the costs of ${day}`, async ({ page }) => {
    await page.route('**/api/reports?*', async (route) => {
      const response = await route.fetch()
      const report = (await response.json()) as { byAgent: { agentId: keyof typeof order }[] }
      for (const row of report.byAgent) Object.assign(row, { spendUsd: order[row.agentId] })
      await route.fulfill({ response, json: report })
    })
    await openUsage(page)
    const spend = page.getByRole('region', { name: 'By agent', exact: true })
    await expect(spend.locator('.usage-spend-name')).toHaveText(Object.keys(order))
    await expect.poll(() => byCost(spend)).toEqual(TEAM)
    // The page may be reading it again when the test ends.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

test('Reports fits 1440×900 and 390×844 with the phone nav above the content', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await pair(page)
  await page.goto('/b/settings')
  const nav = page.getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByRole('button', { name: /^Usage/ })).toHaveCount(0)
  for (const label of [
    'Connections',
    'Tools and triggers',
    'Rules',
    'Notifications',
    'Look',
    'Remote access and security',
    'System',
  ])
    await expect(nav.getByRole('button', { name: new RegExp(`^${label}`) })).toBeVisible()
  await openUsage(page)
  await expect(page.getByRole('region', { name: 'Spend by day' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Jobs done per day' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'By agent', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your approvals' })).toHaveCount(0)

  const jobs = page.getByRole('region', { name: 'Jobs done per day' })
  await expect(jobs.locator('[data-part="bar"]')).toHaveCount(7)
  await expect(jobs.locator('.usage-jobs-bar--busiest')).toHaveCount(1)
  // The fake report moves with the date: the busiest day carries its count, whatever it is today.
  await expect(jobs.locator('.usage-jobs-value')).toHaveText(/^[1-9]\d*$/)
  // The fake report is relative to today: seven weekday labels, whichever day the run lands on.
  await expect(jobs.locator('.usage-jobs-label')).toHaveText(
    Array.from({ length: 7 }, () => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/),
  )
  const spend = page.getByRole('region', { name: 'By agent', exact: true })
  await expect.poll(() => byCost(spend)).toEqual(TEAM)
  // 3.7.13 (owner): a long amount beside the longest bar stays inside the card ("$0.49 estimated" overflowed).
  await spend
    .locator('.usage-spend-value')
    .first()
    .evaluate((node) => {
      node.textContent = '$0.49 estimated'
    })
  // RT.R2-7: with what is missing beside it the text is longer than a phone's card; it wraps and stays inside.
  await spend
    .locator('.usage-spend-value')
    .nth(1)
    .evaluate((node) => {
      node.textContent = '$0.02 estimated · 9 runs not known · 1 still running'
    })
  const card = (await spend.boundingBox())!
  for (const value of await spend.locator('.usage-spend-value').all()) {
    const box = (await value.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width)
  }
  await page.screenshot({ path: testInfo.outputPath('bold-usage-1440.png'), fullPage: true })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.bold-tabbar')).toBeVisible()
  // And on a phone, where the card is narrowest.
  const phoneCard = (await spend.boundingBox())!
  for (const value of await spend.locator('.usage-spend-value').all()) {
    const box = (await value.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(phoneCard.x + phoneCard.width)
  }
  const titleBox = await page.getByRole('heading', { name: 'Reports' }).boundingBox()
  const statsBox = await page.getByRole('region', { name: 'Usage in numbers' }).boundingBox()
  expect(titleBox).not.toBeNull()
  expect(statsBox).not.toBeNull()
  expect(titleBox!.y + titleBox!.height).toBeLessThanOrEqual(statsBox!.y)
  expect(statsBox!.width).toBeGreaterThan(300)

  // Settings on a phone: its section list sits above the section's content.
  await page.goto('/b/settings')
  const sections = page.getByRole('navigation', { name: 'Settings' })
  await expect(sections).toBeVisible()
  const navBox = await sections.boundingBox()
  const mainBox = await page.locator('.bold-settings-page .setmain').boundingBox()
  expect(navBox).not.toBeNull()
  expect(mainBox).not.toBeNull()
  expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(mainBox!.y)
  expect(navBox!.width).toBeGreaterThan(300)
  await page.screenshot({ path: testInfo.outputPath('bold-usage-390.png'), fullPage: true })
})

test('switching the range refetches and updates the CSV link', async ({ page }) => {
  await openUsage(page)
  await openMenu(page)
  await expect(csvLink(page)).toHaveAttribute('href', /range=7d/)
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('/api/reports?') && candidate.url().includes('range=30d'),
  )
  await page.getByRole('button', { name: '30 days' }).click()
  await response
  await expect(page).toHaveURL(/\/b\/reports\?range=30d/)
  await expect(page.getByRole('button', { name: '30 days' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await openMenu(page)
  await expect(csvLink(page)).toHaveAttribute('href', /range=30d/)
})

// Ported from reports.spec.ts (the Reports page was folded into Usage, decision 132): the CSV is a real download.
test('Download CSV delivers the rows of the chosen range', async ({ page }) => {
  await openUsage(page)
  await page.getByRole('button', { name: '30 days' }).click()
  await expect(page).toHaveURL(/range=30d/)
  const downloadPromise = page.waitForEvent('download')
  await openMenu(page)
  await csvLink(page).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^score-report-30d-\d{4}-\d{2}-\d{2}\.csv$/)
  const csv = (await readFile((await download.path())!, 'utf8')).trimEnd().split('\r\n')
  expect(csv[0]).toBe(
    'Agent,Finished,Runs,Median time (min),First-time pass (%),Spend (USD),Runs without a known cost,Runs still open without a cost,Program,Tokens in,Of which cached,Tokens out,At API prices (USD),At most',
  )
  expect(csv.length).toBeGreaterThan(1)
  const names = csv.slice(1).map((line) => line.split(',')[0])
  expect(names).toContain('builder')
})

test('Show as table reveals the same task rows', async ({ page }) => {
  await openUsage(page)
  const card = page.getByRole('region', { name: 'Jobs done per day' })
  await card.getByRole('button', { name: 'Show as table' }).click()
  await expect(card.getByRole('button', { name: 'Hide table' })).toBeVisible()
  const table = card.getByRole('table', { name: 'Jobs done per day, by agent' })
  await expect(table).toBeVisible()
  await expect(table.locator('tbody tr')).not.toHaveCount(0)
  await expect(table.locator('thead th').nth(0)).toHaveText('Day')
  await expect(table.locator('thead th').nth(1)).toHaveText('Jobs done')
})

test('Custom range and the Work by agent table, desktop and phone', async ({ page }) => {
  await openUsage(page)
  const table = page.getByRole('table', { name: 'Work by agent' })
  await expect(table).toBeVisible()
  await expect(table.locator('tbody tr')).not.toHaveCount(0)
  await expect(table.getByRole('rowheader', { name: 'builder' })).toBeVisible()

  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Custom range…' }).click()
  const form = page.getByRole('form', { name: 'Custom range' })
  const from = new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10)
  await form.getByLabel('From').fill(from)
  await form.getByLabel('To').fill(new Date().toISOString().slice(0, 10))
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('/api/reports?') && candidate.url().includes('range=custom'),
  )
  await form.getByRole('button', { name: 'Apply' }).click()
  await response
  await expect(page).toHaveURL(/range=custom&from=/)
  await openMenu(page)
  await expect(csvLink(page)).toHaveAttribute('href', /range=custom&from=/)
  await expect(table).toBeVisible()

  // Phone: the page itself never scrolls sideways; each agent's row opens up, with a name beside each number.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(table.locator('[data-l="Median time"]').first()).toBeVisible()
  const sideways = await table.evaluate((node) => node.scrollWidth - node.clientWidth)
  expect(sideways).toBeLessThanOrEqual(0)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

test('Journey view shows one row per agent and a text alternative', async ({ page }) => {
  await pair(page)
  await page.goto('/b/reports?tab=journey')
  await expect(page.getByRole('heading', { name: /^Journey: tasks, notes/ })).toBeVisible()
  await expect(page.locator('.journey__row').first()).toBeVisible()
  await expect(page.getByRole('list', { name: 'Legend' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Journey counts per agent' })).toBeAttached()
  await page.getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByRole('region', { name: 'Usage in numbers' })).toBeVisible()
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

  test('nothing on Reports keeps a running animation', async ({ page }) => {
    await openUsage(page)
    await page.locator('[data-ui="bold"]').evaluate((root) => {
      const probe = document.createElement('span')
      probe.className = 'livedot'
      probe.dataset.motionProbe = 'true'
      root.append(probe)
    })
    const probe = page.locator('[data-motion-probe="true"]')
    expect(await probe.evaluate((element) => getComputedStyle(element).animationName)).toBe('none')
    const running = await page.locator('[data-ui="bold"]').evaluate((root) =>
      root
        .getAnimations({ subtree: true })
        .filter((animation) => animation.playState === 'running')
        .map((animation) => (animation as CSSAnimation).animationName ?? 'transition'),
    )
    expect(running).toEqual([])
  })
})
