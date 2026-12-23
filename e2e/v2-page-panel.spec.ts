import { expect, test, type Page } from '@playwright/test'
import { composerOf, makeRoom } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U1-17: a page that never ends in the panel. Score stays usable, and "Stop the page" takes it away.
// Wide enough for the room and the panel side by side.
test.use({ channel: 'chromium', viewport: { width: 1600, height: 900 } })

async function openPage(page: Page, script: string) {
  await pair(page)
  const room = await makeRoom(page, 'pages', ['lead', 'builder'])
  const path = `page-${Math.random().toString(36).slice(2, 8)}.html`
  const stored = await page.request.put(
    `/api/agents/builder/workspace/file?path=${encodeURIComponent(path)}`,
    {
      headers: { 'x-score-client': 'web' },
      data: { content: `<!doctype html><p>Begins</p><script>${script}</script>`, etag: null },
    },
  )
  expect(stored.ok(), await stored.text()).toBe(true)
  await page.goto(`/b?room=${room.id}&work=file&file=${encodeURIComponent(`builder/${path}`)}`)
  await expect(page.locator('iframe.bold-file-page')).toBeVisible({ timeout: 15_000 })
}

const HARD = {
  'computes for ever': 'for (;;) {}',
  // Enough to notice, not enough to hurt the computer the tests run on.
  'eats memory':
    'const kept = []; for (let i = 0; ; i++) if (i < 300) kept.push(new Uint8Array(1e6).fill(i))',
  'draws for ever':
    "setInterval(() => { for (let i = 0; i < 5000; i++) document.body.append('x') }, 0)",
}
for (const [what, script] of Object.entries(HARD))
  test(`a page that ${what} leaves Score usable, and can be stopped`, async ({ page }) => {
    test.setTimeout(60_000)
    await openPage(page, script)
    await expect(page.getByText('Sandboxed · no network')).toBeVisible()
    const began = Date.now()
    await composerOf(page).fill('Still here')
    await expect(composerOf(page)).toHaveValue('Still here')
    await page.getByRole('button', { name: 'Stop the page' }).click()
    await expect(page.locator('iframe.bold-file-page')).toHaveCount(0)
    await expect(page.getByText('The page is stopped.')).toBeVisible()
    expect(Date.now() - began).toBeLessThan(5000)
    await expect(composerOf(page)).toHaveValue('Still here')
    await page.getByRole('button', { name: 'Start it again' }).click()
    await expect(page.locator('iframe.bold-file-page')).toBeVisible()
    await page.getByRole('button', { name: 'Stop the page' }).click()
    await expect(page.getByText('The page is stopped.')).toBeVisible()
  })

test('a page without scripts has nothing to stop', async ({ page }) => {
  await openPage(page, '')
  // The page above has an empty script; this one has none.
  await page.route('**/workspace/file?*', (route) =>
    route.request().url().includes('view=page')
      ? route.continue()
      : route.fulfill({ contentType: 'text/plain', body: '<p>Only words</p>' }),
  )
  await page.reload()
  await expect(page.locator('iframe.bold-file-page')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Stop the page' })).toHaveCount(0)
})
