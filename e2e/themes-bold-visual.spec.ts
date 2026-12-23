import { expect, test, type Page } from '@playwright/test'
import { openBoldRoomWith } from './bold-room-fixtures.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { boldThemeIds, wearBuiltin } from './themes-bold-fixtures.ts'
import { visualFixtures, visualHello } from './visual-fixtures.ts'

// PLAN 11.9d: baselines of the new shell under each built-in theme (Score and the six that ship): Room, Team and
// Settings, in dark, light and at phone width. Room reads a fixed fixture (the fake team room moves over time); Team and
// Settings are the fake adapter's own, with the parts that move (the dock, live status) kept out of the picture.
type Variant = 'dark' | 'light' | 'phone'
const sizes: Record<Variant, { width: number; height: number }> = {
  dark: { width: 1440, height: 900 },
  light: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
}
const variants: Variant[] = ['dark', 'light', 'phone']

test.use({ reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-GB' })

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  // The Workbench tab keeps a hidden "Loading" line while another tab is shown: only what is visible counts.
  await expect(page.getByText(/^Loading/).filter({ visible: true })).toHaveCount(0)
  await expect
    .poll(async () => {
      const first = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.waitForTimeout(200)
      return first === (await page.evaluate(() => document.documentElement.scrollHeight))
    })
    .toBe(true)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1)
}

/**
 * Other specs rename, restyle and add agents on the shared fake team, and the header dock and the Room grow with them:
 * every baseline shows the four example agents as the fake adapter seeds them (apps/server/src/hermes/fake/scenario.ts).
 */
async function exampleTeam(page: Page) {
  const example: Record<string, { role: string; color: string; shape: string }> = {
    lead: { role: 'Leads the team', color: '#6B4EFF', shape: 'circle-dot' },
    builder: { role: 'Builds features', color: '#19C39A', shape: 'triangle' },
    reviewer: { role: 'Reviews changes', color: '#FFB61E', shape: 'diamond' },
    designer: { role: 'Designs interfaces', color: '#FF6B8A', shape: 'square' },
  }
  await page.route('**/api/agents', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { items: { id: string }[] }
    const items = body.items
      .filter((item) => item.id in example)
      // The server lists agents by recent activity, which other specs change: the baseline needs a fixed order.
      .sort((a, b) => Object.keys(example).indexOf(a.id) - Object.keys(example).indexOf(b.id))
      // Built from fixed values only: other specs leave lifecycles, models, runtimes and looks behind on the shared fake.
      .map((item) => {
        const { role, color, shape } = example[item.id]!
        return {
          id: item.id,
          name: item.id,
          role,
          style: { color, shape },
          status: 'idle',
          activity: null,
          model: { id: 'fake-model', label: 'Demo model' },
          served: true,
        }
      })
    await route.fulfill({ response, json: { ...body, items } })
  })
}

/**
 * The Agents page with nothing on it that another spec can move: no live events (an agent that starts to work changes its
 * card), no tasks, and the figures of the recorded week.
 */
async function stillTeam(page: Page) {
  await exampleTeam(page)
  await page.route('**/api/stream**', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `event: stream.hello\ndata: ${JSON.stringify(visualHello)}\n\n`,
    }),
  )
  await page.route('**/api/tasks', (route) => route.fulfill({ json: visualFixtures['/api/tasks'] }))
  await page.route('**/api/reports?*', (route) =>
    route.fulfill({ json: visualFixtures['/api/reports?range=7d'] }),
  )
  // A glimpse of a screen depends on what an agent did last. None here.
  await page.route('**/api/watch/overview*', (route) => route.fulfill({ json: { items: [] } }))
}

// A read that is still on its way when a picture is done is no failure.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }))

for (const id of boldThemeIds) {
  for (const variant of variants) {
    const mode = variant === 'dark' ? 'dark' : 'light'
    test.describe(`${id}, ${variant}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize(sizes[variant])
        await page.addInitScript((m) => localStorage.setItem('score.theme', m), mode)
      })

      test('Room', async ({ page }) => {
        await openBoldRoomWith(page, {}, async (p) => {
          await wearBuiltin(p, id, mode)
          await exampleTeam(p)
          // The room fixture has no Results or Workbench: empty ones keep the side panel from showing an error.
          await p.route('**/api/jobs/*/results*', (route) =>
            route.fulfill({ json: { asOfSeq: 12, items: [], screens: [] } }),
          )
          // RT.U1-18: the results of the whole chat.
          await p.route('**/api/rooms/*/results*', (route) =>
            route.fulfill({ json: { asOfSeq: 12, jobs: [], nextCursor: null } }),
          )
          await p.route('**/api/jobs/*/workbench*', (route) =>
            route.fulfill({
              json: { asOfSeq: 12, files: [], looseComments: [], drafts: [], screens: [] },
            }),
          )
        })
        // Desktop lists the jobs as tabs; 3.21.0: a phone opens the chat's conversation, with its bar and composer.
        if (variant === 'phone') {
          await expect(page.locator('.bold-room-head')).toBeVisible()
          await expect(page.getByRole('combobox', { name: 'Message Team room' })).toBeVisible()
        } else
          await expect(
            page.getByRole('separator', { name: /^Topic: Release notes 2\.4/ }),
          ).toBeVisible()
        await settle(page)
        // A picture of an error is a picture of a read this fixture forgot.
        await expect(page.getByRole('alert').filter({ visible: true })).toHaveCount(0)
        // 3.22.0: a chat opens at its first unread message, and where that lands moves by the needs-you cue's late
        // layout (±37px). These baselines are about the theme's colours: shoot the conversation at its end.
        await page.locator('#bold-room-stream').evaluate((el) => {
          el.scrollTop = el.scrollHeight
        })
        await settle(page)
        await expect(page).toHaveScreenshot(`bold-${id}-room-${variant}.png`, {
          animations: 'disabled',
          maxDiffPixelRatio: 0.005,
          // 3.21.0: the chat list is the shared server's real rooms, which other specs add to.
          // So is the count of what waits.
          mask: [
            page.getByRole('complementary', { name: 'Chats', exact: true }),
            page.locator('.bold-nav-count'),
            page.locator('.bold-tab-count'),
          ],
        })
      })

      test('Team', async ({ page }) => {
        await pair(page)
        await wearBuiltin(page, id, mode)
        await stillTeam(page)
        await withLock('roster', async () => {
          await page.goto('/b/agents')
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          await settle(page)
          await expect(page).toHaveScreenshot(`bold-${id}-team-${variant}.png`, {
            fullPage: true,
            animations: 'disabled',
            maxDiffPixelRatio: 0.005,
            // The count of what waits is the shared server's own.
            mask: [page.locator('.bold-nav-count'), page.locator('.bold-tab-count')],
          })
        })
      })

      test('Settings', async ({ page }) => {
        await pair(page)
        await wearBuiltin(page, id, mode)
        await exampleTeam(page)
        await page.goto('/b/settings/look')
        await expect(page.getByRole('heading', { name: 'Look', exact: true })).toBeVisible()
        await settle(page)
        await expect(page).toHaveScreenshot(`bold-${id}-settings-${variant}.png`, {
          fullPage: true,
          animations: 'disabled',
          maxDiffPixelRatio: 0.005,
          // As on Team: the count of what waits is the shared server's own, and other specs change it.
          mask: [page.locator('.bold-nav-count'), page.locator('.bold-tab-count')],
        })
      })
    })
  }
}
