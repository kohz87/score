import { expect, test, type Page } from '@playwright/test'
import { propose, seed, serveApps, type Stage } from './apps-app.ts'
import { pair } from './pair.ts'

// RT.U3-9: the small pictures on the page of the apps run, with the figures of the app. What one of them can't do to Score there.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })

const open: (() => Promise<unknown>)[] = []
test.afterEach(async () => {
  for (const close of open.splice(0)) await close()
})
const BOARD = `<!doctype html><title>Sales</title><h1>Sales</h1><p id="n">No figures yet</p><script>
  scoreApp.listen((m) => { if (m.type === 'data' && m.data) document.getElementById('n').textContent = m.data.total + ' sold' })
  scoreApp.send({ type: 'ready' })
  scoreApp.send({ type: 'save', state: 1 }); scoreApp.send({ type: 'ask', id: 'q', prompt: 'hi' })</script>`
async function start(page: Page) {
  await pair(page)
  const stage = await serveApps(page)
  open.push(stage.close)
  let total = 41
  await page.route(/\/api\/apps\/[^/]+\/data$/, (route) =>
    route.fulfill({ json: { data: { total }, at: '2026-12-23T08:00:00.000Z', state: null } }),
  )
  return { stage, sold: (next: number) => (total = next), ...(await seed(stage)) }
}
const make = async (stage: Stage, id: string, html: string) => {
  await propose(stage, id, html)
  await stage.apps.decide(id, 2, 'accept')
}
const picture = (page: Page, id: string) => page.locator(`.app-picture iframe[src*="${id}"]`)
const text = (page: Page, id: string) => picture(page, id).contentFrame().locator('iframe').contentFrame().locator('#n') // prettier-ignore

test('U3-9f: a dashboard shows its figures on its card, and new ones; nothing is saved, asked or refreshed', async ({
  page,
}) => {
  // prettier-ignore
  const { stage, prices, sold } = await start(page)
  await make(stage, prices, BOARD)
  stage.calls.splice(0)
  await page.goto('/b/apps')
  await expect(text(page, prices)).toHaveText('41 sold')
  sold(42)
  await page.evaluate((id) => (window as unknown as { tellApps(type: string, data: unknown): void }).tellApps('app.data.changed', { id, at: '2026-12-23T09:00:00.000Z' }), prices) // prettier-ignore
  await expect(text(page, prices)).toHaveText('42 sold')
  await page.waitForTimeout(500)
  expect(stage.calls).toEqual([])
})

test('U3-9f: an app that loops takes only its own picture down, and Score answers meanwhile', async ({
  page,
}) => {
  // prettier-ignore
  const { stage, prices, timer } = await start(page)
  await make(stage, prices, BOARD)
  await make(stage, timer, '<!doctype html><p id="n">Loops</p><script>for(;;);</script>')
  await page.goto('/b/apps')
  await expect(picture(page, timer)).toHaveAttribute('src', /\?still=1$/, { timeout: 25_000 })
  await expect(text(page, prices)).toHaveText('41 sold')
  await page.getByRole('link', { name: 'price tracker' }).click()
  await expect(page).toHaveURL(new RegExp(prices))
})

for (const [what, code] of [
  ['takes the keyboard', `const i=document.createElement('input');document.body.append(i);setInterval(()=>i.focus(),50)`], // prettier-ignore
  ['fills the history', `let n=0;setInterval(()=>{location.hash='h'+n++},50)`],
] as const)
  test(`U3-9f: a picture that ${what} stands still`, async ({ page }) => {
    const { stage, timer } = await start(page)
    await make(stage, timer, `<!doctype html><p id="n">Hi</p><script>${code}</script>`)
    await page.goto('/b/apps')
    await expect(picture(page, timer)).toHaveAttribute('src', /\?still=1$/, { timeout: 15_000 })
    const before = await page.evaluate(() => history.length)
    await page.waitForTimeout(500)
    expect(await page.evaluate(() => history.length)).toBe(before)
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('IFRAME')
  })

test('U3-9g: a picture that calls pushState all the time adds nothing to the tab’s history, and runs on', async ({
  page,
}) => {
  const { stage, timer } = await start(page)
  // prettier-ignore
  await make(stage, timer, `<!doctype html><p id="n">Hi</p><script>let n=0;setInterval(()=>{history.pushState(n++,'');document.getElementById('n').textContent=n>20?'Many':'Few'},50)</script>`)
  await page.goto('/b/apps')
  const before = await page.evaluate(() => history.length)
  await expect(text(page, timer)).toHaveText('Many', { timeout: 15_000 })
  expect(await page.evaluate(() => history.length)).toBe(before)
})
