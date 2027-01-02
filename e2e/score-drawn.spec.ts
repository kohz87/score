import { join } from 'node:path'
import { chromium, expect, test, type Locator, type Page } from '@playwright/test'
import { composerOf, makeDirectChat, postToChat, streamOf } from './bold-chat-helpers.ts'
import { fence, SAVED_CHART, SAVED_PAGE, WHOLE_REPLY } from './drawn-samples.ts'
import { noSideScroll } from './goal-helpers.ts'
import { close, outside, settle } from './page-reach-helpers.ts'
import { makeWorker } from './score-worker.ts'
import { panel } from './v2-panel-helpers.ts'

// Decision 284: what a reply holds as a whole page, drawing or diagram is drawn at once, in a space that never changes.

const name = (text: string) => ({ name: text, exact: true })
const WIDTHS = (process.env['SCORE_DRAWN_WIDTHS'] ?? '1440,1920,390').split(',').map(Number)
const HEIGHT: Record<number, number> = { 1920: 1080, 1440: 900, 390: 844 }

/** Opens a chat and answers what makes its agent say a text. */
async function openChat(page: Page, files: Record<string, string> = {}) {
  const id = await makeWorker(page)
  const headers = { 'x-score-client': 'web' }
  for (const [path, content] of Object.entries(files)) {
    const made = await page.request.put(`/api/agents/${id}/workspace/file?path=${path}`, { headers, data: { content, etag: null } }) // prettier-ignore
    expect(made.ok(), await made.text()).toBe(true)
  }
  const chat = await makeDirectChat(page, id, 'Drawings')
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  return (text: string) =>
    postToChat(page, chat.roomId, chat.id, `Please draw [fake:echo]\n${text}`)
}
/** The agent's message, not the one that asks with the same words. */
const reply = (page: Page) => streamOf(page).locator('.bold-message', { has: page.locator('.chat-drawn') }).last() // prettier-ignore
const drawn = (page: Page, n: number) => reply(page).locator('.chat-drawn').nth(n)
const inside = (one: Locator) =>
  one.locator('iframe').contentFrame().locator('iframe').contentFrame()
/** Where everything of the reply stands in it, and how high it is. */
const places = (page: Page) =>
  reply(page)
    .locator('.chat-md')
    .last()
    .evaluate((all) => {
      const from = all.getBoundingClientRect().y
      return [...all.children].map((one) => {
        const { y, height } = one.getBoundingClientRect()
        return [one.tagName, Math.round(y - from), Math.round(height)]
      })
    })

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of WIDTHS)
    test(`drawn at once, and nothing moves: ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(120_000)
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        viewport: { width, height: HEIGHT[width] ?? 900 },
      })
      const shot = async (what: string) => {
        const folder = process.env['SCORE_DRAWN_SHOTS']
        if (folder)
          await page.screenshot({ path: join(folder, `${what}-${width}-${colorScheme}.png`) })
      }
      const answer = await openChat(page, { 'chart.svg': SAVED_CHART, 'page.html': SAVED_PAGE })
      await answer(WHOLE_REPLY)
      // Half written it has its space already.
      const quiet = reply(page).getByText('Drawing when the reply is done').first()
      await expect(quiet).toBeVisible({ timeout: 20_000 })
      await expect(drawn(page, 0).getByRole('button', name('Code'))).toBeDisabled()
      const space = (await drawn(page, 0).boundingBox())!.height
      await shot('writing')
      await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })

      const [costs, order, wrong, saved] = [0, 1, 2, 3].map((n) => drawn(page, n)) as [Locator, Locator, Locator, Locator] // prettier-ignore
      const before = await places(page)
      await costs.evaluate((one) => one.scrollIntoView({ block: 'center' }))
      await expect(inside(costs).getByText('Transport')).toBeVisible({ timeout: 15_000 })
      expect((await costs.boundingBox())!.height).toBe(space)
      await expect(costs.locator('.chat-code-label')).toHaveText('Monthly costs')
      const ground = inside(costs).locator('body').evaluate((body) => getComputedStyle(body).backgroundColor) // prettier-ignore
      expect(await ground).toBe(colorScheme === 'dark' ? 'rgb(28, 33, 39)' : 'rgb(255, 255, 255)')
      await shot('page')
      await inside(costs).locator('path[data-n="Food"]').click()
      await expect(inside(costs).locator('#sum')).toHaveText('Food')

      // The code is in the same space, and back.
      const at = (await costs.boundingBox())!
      // Playwright's own click would scroll first.
      const press = (words: string) => costs.getByRole('button', name(words)).evaluate((one) => (one as HTMLButtonElement).click()) // prettier-ignore
      await press('Code')
      await expect(costs.locator('pre')).toContainText('<!doctype html>')
      await expect(costs.locator('iframe')).toHaveCount(0)
      expect(await costs.boundingBox()).toEqual(at)
      await shot('code')
      await press('Drawing')
      await expect(inside(costs).getByText('Transport')).toBeVisible({ timeout: 15_000 })
      expect(await costs.boundingBox()).toEqual(at)

      await order.evaluate((one) => one.scrollIntoView({ block: 'center' }))
      const picture = order.getByRole('img', name('How an order goes'))
      await expect(picture).toBeVisible({ timeout: 20_000 })
      expect(await picture.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(100) // prettier-ignore
      await expect(wrong.getByText('This diagram has a mistake, so here is its code.')).toBeVisible({ timeout: 20_000 }) // prettier-ignore
      await expect(wrong.locator('pre')).toContainText('A --> ((')
      await shot('diagram')
      await saved.evaluate((one) => one.scrollIntoView({ block: 'center' }))
      await expect(inside(saved).getByText('Transport')).toBeVisible({ timeout: 15_000 })
      const chart = reply(page).getByRole('img', name('Saved costs'))
      await chart.scrollIntoViewIfNeeded()
      await expect.poll(() => chart.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(260) // prettier-ignore
      await shot('saved')
      // A few lines stay as they were.
      await expect(reply(page).getByRole('button', name('Preview'))).toHaveCount(1)
      expect(await places(page)).toEqual(before)
      await noSideScroll(page)

      await order.scrollIntoViewIfNeeded()
      await order.getByRole('link', name('Open larger')).click()
      await expect(panel(page).getByRole('img', { name: /how-an-order-goes/ })).toBeVisible({ timeout: 20_000 }) // prettier-ignore
      await shot('larger')
      await page.close()
    })

test('only drawings near the screen are live, and they come back without moving anything', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const answer = await openChat(page)
  const many = Array.from({ length: 10 }, (_, n) => fence('html', `<!doctype html><title>Costs ${n}</title><script>document.write('Transport')</script>`)) // prettier-ignore
  await answer([...many, 'That was all.'].join('\n\n'))
  await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })
  const before = await places(page)
  await expect(inside(drawn(page, 9)).getByText('Transport')).toBeVisible({ timeout: 20_000 })
  await expect(drawn(page, 0).locator('iframe')).toHaveCount(0)
  await drawn(page, 0).evaluate((one) => one.scrollIntoView())
  await expect(inside(drawn(page, 0)).getByText('Transport')).toBeVisible({ timeout: 20_000 })
  await expect(drawn(page, 9).locator('iframe')).toHaveCount(0)
  expect(await reply(page).locator('iframe').count()).toBeLessThanOrEqual(5)
  expect(await places(page)).toEqual(before)
})

const words = (title: string) => ({ title, html: (script: string) => fence('html', `<!doctype html><title>${title}</title><p id="t">${title}</p><input id="i" autofocus><div style="height:3000px"></div><b id="end">end</b><script>${script}</script>`) }) // prettier-ignore
const LOOPS = words('Loops').html('for(;;);')
const GOOD = words('Good').html("document.getElementById('t').textContent = 'It runs'")
const STOPPED = 'This page was stopped, so here is its code.'

test('a page that loops, takes the keyboard, scrolls or calls out does the chat no harm', async () => {
  test.setTimeout(120_000)
  // The whole browser gives closed frames a process of their own; the small one that the other specs use doesn't.
  const browser = await chromium.launch({ channel: 'chromium' })
  const page = await browser.newPage({
    ...{ baseURL: test.info().project.use.baseURL!, viewport: { width: 1440, height: 900 } },
  })
  const answer = await openChat(page)
  const there = await outside()
  const calls = words('Calls').html(
    `fetch('${there.url}').catch(()=>{});new Image().src='${there.url}/b';setInterval(()=>{document.getElementById('end').scrollIntoView();document.getElementById('i').focus();focus()},100)`,
  )
  await answer([calls, LOOPS, GOOD, 'That was all.'].join('\n\n'))
  await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })
  const box = composerOf(page)
  await box.click()
  const scroller = () => reply(page).evaluate((one) => one.getBoundingClientRect().y)
  const before = await scroller()
  for (const letter of 'still typing while it runs') {
    await page.keyboard.type(letter)
    await page.waitForTimeout(60)
  }
  await expect(box).toHaveValue('still typing while it runs')
  expect(Math.abs((await scroller()) - before)).toBeLessThanOrEqual(1)
  // Only the one that loops is gone; the one after it runs.
  await expect(drawn(page, 1).getByText(STOPPED)).toBeVisible({ timeout: 40_000 })
  await expect(inside(drawn(page, 2)).getByText('It runs')).toBeVisible({ timeout: 20_000 })
  await expect(drawn(page, 1).getByRole('button', name('Drawing'))).toBeVisible()
  // The first one runs near the screen, and the keyboard stays in Score.
  await drawn(page, 0).evaluate((one) => one.scrollIntoView())
  await box.evaluate((one) => (one as HTMLElement).focus())
  const at = await scroller()
  await page.waitForTimeout(2000)
  await page.keyboard.type('!')
  await expect(box).toHaveValue('still typing while it runs!')
  expect(Math.abs((await scroller()) - at)).toBeLessThanOrEqual(1)
  expect(there.connections()).toBe(0)
  close(there)
  await browser.close()
})

test('a page that scrolls by its address is put back each time, and stopped in the end', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const answer = await openChat(page)
  const climbs = words('Climbs').html(
    "let n=0;setInterval(()=>{location.hash=n++%2?'end':'t'},400)",
  )
  await answer([climbs, 'word\n\n'.repeat(60), 'That was all.'].join('\n\n'))
  await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })
  await drawn(page, 0).evaluate((one) => one.scrollIntoView({ block: 'end' }))
  const at = (await drawn(page, 0).boundingBox())!.y
  await composerOf(page).focus()
  await expect(drawn(page, 0).getByText(STOPPED)).toBeVisible({ timeout: 20_000 })
  await settle(page)
  expect(Math.abs((await drawn(page, 0).boundingBox())!.y - at)).toBeLessThanOrEqual(1)
  await expect(composerOf(page)).toBeFocused()
})

test('where a page can hang the whole tab, it doesn’t start by itself when Score is opened again', async ({
  context,
}) => {
  const page = await context.newPage()
  const answer = await openChat(page)
  const address = page.url()
  await answer([LOOPS, GOOD, 'That was all.'].join('\n\n'))
  await page.waitForResponse((response) => response.url().includes('view=page'), { timeout: 20_000 }) // prettier-ignore
  await page.waitForTimeout(1000)
  const again = await context.newPage()
  await again.goto(address)
  await expect(drawn(again, 0).getByText(STOPPED)).toBeVisible({ timeout: 20_000 })
  await expect(inside(drawn(again, 1)).getByText('It runs')).toBeVisible({ timeout: 20_000 })
})
