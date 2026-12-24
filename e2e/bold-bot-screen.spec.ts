import { expect, test } from '@playwright/test'
import { makeHermesAgent, removeLeftAgent } from './left-agents.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'

// 3.3.0: the live Bot Desktop card on the agent's screen page, against the fake adapter.
test.use({ reducedMotion: 'reduce' })

test('keeper shows a live, updating image', async ({ page }) => {
  await pair(page)
  await page.goto('/b/screen/keeper')
  const img = page.getByAltText('keeper’s screen, live')
  await expect(img).toBeVisible()
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0)
  const first = await img.getAttribute('src')
  await expect.poll(() => img.getAttribute('src'), { timeout: 4000 }).not.toBe(first)
})

test('the screen of an agent without a running desktop is off', async ({ page }, info) => {
  await pair(page)
  const id = `no-desktop-${info.repeatEachIndex}-${info.retry}`
  await withLock('roster', async () => {
    await makeHermesAgent(page, id, 'Has no desktop')
    try {
      await page.goto(`/b/screen/${id}`)
      await expect(page.getByText(/^The screen is off\./)).toBeVisible()
    } finally {
      await removeLeftAgent(page, id)
    }
  })
})

test('no horizontal scroll on a phone', async ({ page }) => {
  await pair(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/b/screen/keeper')
  await expect(page.getByAltText('keeper’s screen, live')).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflow).toBe(false)
})
