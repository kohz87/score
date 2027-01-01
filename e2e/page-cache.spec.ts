import { chromium, expect, test as base, type Page } from '@playwright/test'
import { makeRoom } from './rooms.ts'

// DT-26: Chrome keeps a page that was left, for the way back, and with it the page's open connections. After five full loads the live
// streams of the kept pages held every connection that a browser opens to one server, and the next page stayed at "Loading…".
// Playwright turns that cache off, so these tests start a Chrome of their own that has it, as a person's has.

const test = base.extend<{ page: Page }>({
  page: async ({ baseURL, storageState }, use) => {
    const browser = await chromium.launch({
      channel: 'chromium',
      ignoreDefaultArgs: ['--disable-back-forward-cache'],
    })
    const context = await browser.newContext({ baseURL: baseURL!, storageState: storageState! })
    await use(await context.newPage())
    await browser.close()
  },
})
/**
 * Lives as long as the document itself, so it tells a page that was kept from one that was loaded again. Chrome drops a kept page that the
 * service worker takes over, which it does once, on the first visit of all ("serviceworker-claimed"): so that comes first.
 */
const mark = async (page: Page) => {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await page.evaluate(() => void Object.assign(window, { kept: true }))
}
/** A page that was kept doesn't load again, so nothing waits for that here. */
const goBack = (page: Page) => page.goBack({ waitUntil: 'commit' })
const isKept = (page: Page) =>
  page.evaluate(() => {
    const [load] = performance.getEntriesByType('navigation') as unknown as {
      notRestoredReasons?: unknown
    }[]
    return 'kept' in window || JSON.stringify([location.href, load?.notRestoredReasons ?? null])
  })

test('twelve pages in a row are all there, and the one before is kept', async ({ page }) => {
  test.setTimeout(180_000)
  const there: boolean[] = []
  for (let n = 0; n < 12; n += 1) {
    const settings = n % 2 === 1
    await page.goto(settings ? '/b/settings/computer' : '/b?with=lead')
    const shown = settings
      ? page.getByRole('heading', { name: 'Computer', exact: true }).first()
      : page.getByRole('combobox', { name: /^Message/ })
    const isThere = async () => {
      await shown.waitFor({ timeout: 8000 })
      await expect(page.getByText('Loading…')).toHaveCount(0, { timeout: 8000 })
      return true
    }
    there.push(await isThere().catch(() => false))
    await mark(page)
  }
  expect(there).toEqual(there.map(() => true))
  await goBack(page)
  expect(await isKept(page)).toBe(true)
})

test('a page that comes back shows what happened meanwhile, and goes on hearing', async ({
  page,
}) => {
  await page.goto('/b?with=lead')
  const link = (name: string) => page.getByRole('link', { name: new RegExp(name) }).first()
  const before = await makeRoom(page, 'cache-a')
  await expect(link(before.name)).toBeVisible()
  await mark(page)
  await page.goto('/b/settings/computer')
  const during = await makeRoom(page, 'cache-b')
  await goBack(page)
  expect(await isKept(page)).toBe(true)
  await expect(link(during.name)).toBeVisible()
  const after = await makeRoom(page, 'cache-c')
  await expect(link(after.name)).toBeVisible()
})
