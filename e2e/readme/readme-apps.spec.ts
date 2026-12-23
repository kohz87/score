import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { pair } from '../pair.ts'
import { samplesURL } from './playwright.config.ts'

// The README's picture of a running app, from the samples of fake mode. In a file of its own: only the whole browser runs an app.
test.use({
  ...{ baseURL: samplesURL, channel: 'chromium', serviceWorkers: 'block' },
  ...{ colorScheme: 'dark', reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-GB' },
  viewport: { width: 1440, height: 800 },
})

test('apps', async ({ page }) => {
  await pair(page, 'samples')
  await page.goto('/b/apps')
  await page.getByRole('link', { name: 'cost dashboard' }).click()
  const inside = page.frameLocator('.app-run-box iframe').frameLocator('iframe')
  await expect(inside.locator('#spent')).toHaveText('$32.90')
  await page.evaluate(() => document.fonts.ready)
  const path = fileURLToPath(new URL('../../docs/screenshots/apps.png', import.meta.url))
  await page.screenshot({ path, animations: 'disabled' })
})
