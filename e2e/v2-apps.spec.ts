import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { checkCards, checkEdges, checkGaps, checkLists, checkRows } from './alignment-checks.ts'
import { checkFrame } from './alignment-frame.ts'
import { exceptions } from './alignment-exceptions.ts'
import { installGeometry } from './alignment-geometry.ts'
import { PRICES, propose, seed, serveApps, TIMER } from './apps-app.ts'
import { composerOf } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U3-7: the grid of apps, one app, its settings, and "Save as app" beside a chat, in the browser people have. What an app
// can do to Score's own row, and what a theme can, is in v2-apps-row.spec.ts. SCORE_APPS_OUT=<folder> keeps the pictures.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })

const open: (() => Promise<unknown>)[] = []
test.afterEach(async () => {
  for (const close of open.splice(0)) await close()
})
async function start(page: Page, roomId?: string) {
  const stage = await serveApps(page, roomId)
  open.push(stage.close)
  return stage
}
const out = process.env.SCORE_APPS_OUT
/** The app’s own page: Score's frame, and in it the closed one (apps/serve.ts). */
const inside = (page: Page) => page.frameLocator('.app-run-box iframe').frameLocator('iframe')

async function lines(page: Page, frame?: number) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(installGeometry, exceptions)
  const found: string[] = []
  for (const check of [checkCards, checkLists, checkRows, checkGaps, checkEdges])
    found.push(...(await page.evaluate(check)))
  return frame ? [...found, ...(await checkFrame(page, frame, 'page'))] : found
}

for (const [width, height] of [
  [1440, 900],
  [1000, 800],
  [390, 844],
] as const)
  for (const scheme of ['dark', 'light'] as const)
    test(`the three pages stand on their lines at ${width} px, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await pair(page)
      const stage = await start(page)
      const { timer, prices } = await seed(stage)
      const all: Record<string, string[]> = {}
      const look = async (name: string, frame?: number) => {
        // What a page still loads moves it: measured once two readings are the same.
        let found = await lines(page, frame)
        await expect(async () => {
          const before = found
          found = await lines(page, frame)
          expect(found).toEqual(before)
        }).toPass({ timeout: 15_000, intervals: [300] })
        if (found.length) all[name] = found
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true }) // prettier-ignore
      }
      await page.goto('/b/apps')
      await expect(page.locator('.app-picture iframe')).toHaveCount(2)
      await look('grid', width)
      await page.getByRole('link', { name: 'price tracker' }).click()
      await expect(page.locator('.app-run-box iframe')).toBeVisible()
      await look('app')
      const long =
        'The weekly stand-up timer of the team with a rather long name for a phone of today'
      await stage.apps.change(timer, { name: long.slice(0, 80) })
      await propose(stage, timer, TIMER.replace('64px', '96px'), `Larger numbers. ${long} ${long}`)
      await page.goto('/b/apps')
      await expect(page.getByText('Version 2 is ready')).toBeVisible()
      await look('grid-long', width)
      await page.goto(`/b/apps/${timer}`)
      await expect(page.getByText(/made version 2/)).toBeVisible()
      await look('waiting')
      await page.getByRole('navigation', { name: 'Views of the app' }).getByText('Settings').click()
      await expect(page.getByRole('heading', { name: 'Versions' })).toBeVisible()
      await look('settings')
      await page.getByRole('button', { name: 'Delete app' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await look('delete')
      await page.getByRole('dialog').getByRole('button', { name: 'Delete app' }).click()
      await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
      await look('undo')
      expect(all).toEqual({})
      expect(prices).toBeTruthy()
    })

test('U3-7a: a hostile page in a card leaves the grid as it is, and ends as a still picture', async ({
  page,
}) => {
  await pair(page)
  const stage = await start(page)
  const { timer } = await seed(stage)
  await page.setViewportSize({ width: 1000, height: 800 })
  const boxes = () =>
    page.evaluate(() => {
      const of = (one: Element) => {
        const { x, y, width, height } = one.getBoundingClientRect()
        return [one.className, x, y, width, height].join(' ')
      }
      const all = [...document.querySelectorAll('.bold-shell, .bold-rail, .page, .page *')]
      return { all: all.map(of), width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight } // prettier-ignore
    })
  await page.goto('/b/apps')
  await expect(page.locator('.app-picture iframe')).toHaveCount(2)
  const before = await boxes()

  const hostile = `<!doctype html><style>*{position:fixed;inset:-9999px;width:99999px;height:99999px;z-index:2147483647}@keyframes a{to{transform:rotate(1turn) scale(99)}}div{animation:a .01s infinite;background:red}</style>
    <body onload="top.location='/b/settings'"><div>${'x'.repeat(5000)}</div><iframe src="/b"></iframe><meta http-equiv="refresh" content="0;url=/b">
    <script>parent.postMessage({type:'ask',id:'1',prompt:'hi'},'*');fetch('/api/apps');open('/b');for(;;);</script>`
  await propose(stage, timer, hostile)
  await stage.apps.decide(timer, 2, 'accept')
  // Only the version that is named has changed; the rest of the cards has the words it had.
  await stage.apps.change(timer, { asksModel: false })
  stage.calls.splice(0)
  await page.reload()
  await expect(page.getByText('version 2')).toBeVisible()
  // It loops: it is found out, and every picture starts anew without it.
  const still = page.locator('.app-picture iframe[src$="?still=1"]')
  await expect(still).toHaveAttribute('src', new RegExp(timer), { timeout: 25_000 })
  await expect(page.locator('.app-picture iframe')).toHaveCount(2)
  await page.waitForTimeout(1500)
  expect(await boxes()).toEqual(before)
  expect(stage.calls).toEqual([])
  expect(stage.pages.length).toBeGreaterThan(2)
  expect(page.url()).toMatch(/\/b\/apps$/)
  expect(page.context().pages()).toHaveLength(1)
  // Whatever lies in the picture, the card opens the app.
  const picture = (await page.locator('.app-picture').first().boundingBox())!
  await page.mouse.click(picture.x + picture.width / 2, picture.y + picture.height / 2)
  await expect(page).toHaveURL(/\/b\/apps\/.+/)
})

test('an app keeps what one does in it; a version one only looks at saves nothing', async ({
  page,
}) => {
  await pair(page)
  const stage = await start(page)
  const { timer } = await seed(stage)
  await page.goto(`/b/apps/${timer}`)
  const press = () => inside(page).getByRole('button', { name: 'Next speaker' }).click()
  await press()
  await expect.poll(() => stage.calls).toEqual([`PUT /api/apps/${timer}/state {"state":{"left":80}}`]) // prettier-ignore
  await propose(stage, timer, TIMER.replace('Stand-up timer</b>', 'Another timer</b>'))
  await page.getByRole('button', { name: 'Look at it' }).click()
  await expect(inside(page).getByText('Another timer')).toBeVisible()
  stage.calls.splice(0)
  await press()
  await expect(inside(page).locator('#n')).toHaveText('00:80')
  await page.getByRole('button', { name: 'Back to version 1' }).click()
  await expect(inside(page).getByText('Another timer')).toHaveCount(0)
  await page.waitForTimeout(500)
  expect(stage.calls).toEqual([])
  // The answer is lost, the version is used all the same.
  stage.next.push('lost')
  await page.getByRole('button', { name: 'Use it' }).click()
  // Asked of the frame that goes away, the browser answers with an error.
  await expect(page.locator('.app-run-box iframe')).toHaveAttribute('src', /versions\/2\//)
  await expect(inside(page).getByText('Another timer')).toBeVisible()
  await expect(page.getByText(/made version 2/)).toHaveCount(0)
  await expect(page.getByText(/may not have been saved/)).toHaveCount(0)
})

test('a long name and note on a low screen leave the app its room (NEW U3-7a)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await pair(page)
  const stage = await start(page)
  const { timer } = await seed(stage)
  await stage.apps.change(timer, { name: 'A long name of an app '.repeat(3).trim() })
  await propose(stage, timer, TIMER.replace('64px', '96px'), 'What the agent changed. '.repeat(20))
  await page.goto(`/b/apps/${timer}`)
  await expect(page.locator('.app-run-box iframe')).toBeAttached()
  const height = async () => (await page.locator('.app-run-box').boundingBox())!.height
  await expect.poll(height).toBeGreaterThanOrEqual(240)
  await inside(page).getByRole('button', { name: 'Next speaker' }).click()
  await expect(inside(page).locator('#n')).toHaveText('00:80')
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(390)
})

test('the bar of a phone never covers the end of an app or of its settings (NEW U3-8d)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await pair(page)
  const stage = await start(page)
  const { timer } = await seed(stage)
  const bar = async () => (await page.locator('.bold-tabbar').boundingBox())!.y
  const end = async (part: string) => {
    const box = (await page.locator(part).boundingBox())!
    return box.y + box.height
  }
  await page.goto(`/b/apps/${timer}`)
  await expect(page.locator('.app-run-box iframe')).toBeAttached()
  expect(await end('.app-run-box')).toBe(await bar())
  await page.goto(`/b/apps/${timer}?view=settings`)
  await expect(page.getByRole('button', { name: 'Delete app' })).toBeVisible()
  // It grows while its models load.
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    expect(await end('.app-settings')).toBeLessThan(await bar())
  }).toPass({ timeout: 10_000 })
})

test('opening another app ends the first one', async ({ page }) => {
  await pair(page)
  const stage = await start(page)
  const { timer, prices } = await seed(stage)
  await page.goto(`/b/apps/${timer}`)
  await expect(page.frameLocator('.app-run-box iframe').locator('iframe')).toBeAttached()
  await page.locator('.app-head').getByRole('link', { name: 'Apps' }).click()
  await expect(page.locator('.app-run-box')).toHaveCount(0)
  await page.getByRole('link', { name: 'price tracker' }).click()
  await expect(page.locator('.app-run-box iframe')).toHaveAttribute('src', new RegExp(prices))
  expect(await page.locator('iframe').count()).toBe(1)
})

test('a card that is drawn again under the finger still opens (pictures-8)', async ({ page }) => {
  await pair(page)
  const stage = await start(page)
  const { timer } = await seed(stage)
  await page.goto('/b/apps')
  const box = (await page.getByRole('link', { name: 'standup timer' }).boundingBox())!
  await page.mouse.move(box.x + 5, box.y + 5)
  await page.mouse.down()
  await stage.apps.change(timer, { asksModel: true })
  await expect(page.getByText('Asks a model')).toBeVisible()
  await page.mouse.up()
  await expect(page).toHaveURL(new RegExp(`/b/apps/${timer}$`))
})

test('“Change it by asking” stands in the real composer of the maker’s chat', async ({ page }) => {
  await pair(page)
  const stage = await start(page)
  const { timer } = await seed(stage)
  await page.goto(`/b/apps/${timer}`)
  await page.getByRole('button', { name: 'Change it by asking' }).click()
  await expect(page).toHaveURL(/\/b\?with=designer/)
  await expect(composerOf(page)).toHaveValue('Change the app "standup timer": ')
})

for (const width of [1440, 390])
  test(`a page beside the chat becomes an app, and then its next version, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await pair(page)
    const { room } = (await (await page.request.get('/api/team-room')).json()) as {
      room: { id: string }
    }
    const stage = await start(page, room.id)
    const answer = await page.request.get(`/api/rooms/${room.id}/messages?limit=50&all=1`)
    for (const { id } of ((await answer.json()) as { items: { id: string }[] }).items) stage.say(id)
    let html = PRICES
    await page.route('**/api/agents/designer/workspace/file**', (route) => {
      const { etag } = stage.put('prices.html', html, 'any')
      if (route.request().url().includes('view=page'))
        return route.fulfill({ contentType: 'text/html', body: html })
      return route.fulfill({
        headers: { etag: `"${etag}"`, 'content-type': 'text/plain; charset=utf-8' },
        body: html,
      })
    })
    const file = `/b?room=${room.id}&work=file&file=${encodeURIComponent('designer/prices.html')}`
    await page.goto(file)
    await page.getByRole('button', { name: 'Save as app' }).click()
    const dialog = page.getByRole('dialog', { name: 'Save as app' })
    await expect(dialog.getByLabel('Name')).toHaveValue('prices')
    if (out) await page.screenshot({ path: join(out, `save-${width}.png`) })
    expect(await lines(page)).toEqual([])
    // Lost, but done: no second app.
    stage.next.push('lost')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog.getByText('“prices” is saved as an app.')).toBeVisible()
    expect(stage.apps.list()).toHaveLength(1)
    await dialog.getByRole('button', { name: 'Close' }).click()
    html = PRICES.replace('$12', '$13')
    await page.goto(file)
    await page.getByRole('button', { name: 'Save as new version' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Version 2 of “prices” is saved, and runs now.')).toBeVisible()
    await page.getByRole('link', { name: 'Open the app' }).click()
    await expect(page.getByRole('heading', { name: 'prices', level: 1 })).toBeVisible()
    await expect(inside(page).getByText('$13')).toBeVisible()
  })
