import { expect, test, type Page } from '@playwright/test'
import { inspector, openRecipes, showText } from './bold-recipes-helpers.ts'
import { pair } from './pair.ts'

// Owner, 2026-11-10, kept for RT.U1-3: the Designer · Scheduled · Runs views sit at the same place on every Workflows
// page, so switching between them doesn't move them. Also by keyboard, with no sideways scroll, in both themes and with
// reduced motion, and an unsaved workflow still asks before a view takes its place.

const VIEWS = [
  { name: 'Designer', path: '/b/workflows' },
  { name: 'Scheduled', path: '/b/workflows/scheduled' },
  { name: 'Runs', path: '/b/workflows/runs' },
] as const

const views = (page: Page) => page.getByRole('navigation', { name: 'Workflows views' })

async function noSideScroll(page: Page, label: string) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, label).toBeLessThanOrEqual(0)
}

for (const scheme of ['dark', 'light'] as const) {
  for (const size of [
    { width: 1920, height: 1000 },
    { width: 1440, height: 900 },
    { width: 1000, height: 800 },
    { width: 390, height: 844 },
  ]) {
    test.describe(`${scheme} ${size.width}px`, () => {
      test.use({ viewport: size, colorScheme: scheme, reducedMotion: 'reduce' })

      test('the views stay put, work by keyboard and nothing scrolls sideways', async ({
        page,
      }) => {
        await pair(page)
        const boxes: { x: number; y: number }[] = []
        for (const view of VIEWS) {
          await page.goto(view.path)
          const link = views(page).getByRole('link', { name: 'Designer' })
          await expect(link).toBeVisible()
          await expect(views(page).getByRole('link', { name: view.name })).toHaveAttribute(
            'aria-current',
            'page',
          )
          await page.evaluate(() => document.fonts.ready)
          const box = (await link.boundingBox())!
          boxes.push({ x: Math.round(box.x), y: Math.round(box.y) })
          if (size.width <= 600) expect(box.height).toBeGreaterThanOrEqual(44)
          await noSideScroll(page, `${view.name} at ${size.width}`)
        }
        for (const box of boxes.slice(1)) expect(box, JSON.stringify(boxes)).toEqual(boxes[0])

        await page.goto('/b/workflows')
        await views(page).getByRole('link', { name: 'Designer' }).focus()
        for (const view of VIEWS.slice(1)) {
          await page.keyboard.press('Tab')
          const link = views(page).getByRole('link', { name: view.name })
          await expect(link).toBeFocused()
          expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
        }
        await page.keyboard.press('Enter')
        await expect(page).toHaveURL(/\/b\/workflows\/runs$/)

        await openRecipes(page, 'new')
        await noSideScroll(page, `the editor at ${size.width}`)
      })
    })
  }
}

test('an unsaved workflow asks before Scheduled or Runs takes its place', async ({ page }) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRecipes(page, 'new')
  await showText(page)
  await inspector(page).getByLabel('Title').fill('Changed, not saved')
  for (const name of ['Scheduled', 'Runs']) {
    const asked = page.waitForEvent('dialog').then((prompt) => prompt.dismiss())
    await views(page).getByRole('link', { name }).click({ noWaitAfter: true })
    await asked
    await expect(page).toHaveURL(/\/b\/workflows\/new$/)
    await expect(inspector(page).getByLabel('Title')).toHaveValue('Changed, not saved')
  }
})

// Up to 900px the settings are a sheet: the canvas keeps the page, and picking a step brings its settings into view.
test('at 880px picking a step opens its settings over the canvas', async ({ page }) => {
  await pair(page)
  await page.setViewportSize({ width: 880, height: 560 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openRecipes(page, 'new')
  const settings = page.getByRole('complementary', { name: 'Selected step' })
  await expect(settings).toHaveCount(0)
  await page.locator('.rl-card[data-node="step1"]').click()
  await expect(settings).toBeInViewport({ ratio: 0.9 })
})

test('the on/off switch of a schedule is a pill of the theme, not the browser’s grey box', async ({
  page,
}) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  // One agent's job, stood in for: only an agent's job has the switch, and the fake team has none.
  const job = {
    id: 'builder:r1',
    agentId: 'builder',
    title: 'Morning summary',
    schedule: '0 8 * * *',
  }
  const rest = { description: 'Summarise yesterday', enabled: true, deliverTo: null }
  const empty = { lastRunAt: null, nextRunAt: null, model: null, provider: null }
  await page.route('**/api/routines', (route) =>
    route.fulfill({ json: { items: [{ ...job, ...rest, ...empty }], unreadable: [] } }),
  )
  await page.goto('/b/workflows/scheduled')
  const state = page.getByRole('switch').first()
  const look = await state.evaluate((el) => {
    const probe = document.createElement('span')
    probe.style.background = 'var(--field)'
    el.parentElement!.append(probe)
    const field = getComputedStyle(probe).backgroundColor
    probe.remove()
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, field, radius: parseFloat(style.borderRadius) }
  })
  expect(look.background).toBe(look.field)
  expect(look.radius).toBeGreaterThanOrEqual(18)
})
