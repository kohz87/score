import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { pair } from '../pair.ts'
import { samplesURL } from './playwright.config.ts'

// The README's picture of Code, from the samples of fake mode: a comment that builder answered, and a command.
test.use({
  ...{ baseURL: samplesURL, channel: 'chromium', serviceWorkers: 'block' },
  ...{ colorScheme: 'dark', reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-GB' },
  viewport: { width: 1440, height: 900 },
})

test('code', async ({ page }) => {
  await pair(page, 'samples')
  const feed = 'apps/server/src/rooms/feed.ts'
  await page.goto(`/b/code/project%3Asample-score?path=${encodeURIComponent(feed)}`)
  await expect(page.getByRole('textbox', { name: `Text of ${feed}` })).toBeVisible()
  await page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^4$/ }).click()
  await page
    .getByRole('textbox', { name: 'Comment on line 4' })
    .fill('Can two events have the same time?')
  await page.getByRole('button', { name: 'Add comment' }).click()
  await expect(page.getByText(/I moved the order into a function/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('textbox', { name: 'Command' }).fill('pnpm test')
  await page.getByRole('textbox', { name: 'Command' }).press('Enter')
  await expect(page.getByText(/412 tests passed/)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('is in this file')).toHaveCount(0, { timeout: 60_000 })
  await page.evaluate(() => document.fonts.ready)
  const path = fileURLToPath(new URL('../../docs/screenshots/code.png', import.meta.url))
  await page.screenshot({ path, animations: 'disabled' })
})
