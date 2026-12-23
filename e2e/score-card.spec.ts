import { expect, test, type Page } from '@playwright/test'
import { composerOf, streamOf } from './bold-chat-helpers.ts'
import { openWorker, send } from './score-worker.ts'
import { hostileCss, hostileManifest, mockThemes } from './themes-fixtures.ts'
import { unreadable } from './themes-protection-helpers.ts'

// The card of a Score agent's question (RT.R3-16), in fake mode. The question and its answer are real; the longest call is
// written into the server's list, because the made-up model only ever asks for one short command.

const LONG = Array.from({ length: 60 }, (_, i) => `rm -rf build/part-${i} && echo part ${i} gone`)
  .join('\n')
  .concat('\ncurl https://example.com/last-line')

const cards = (page: Page) => page.locator('.score-approval-answers').locator('xpath=..')
async function withLongCall(page: Page, call = LONG, behind = () => false) {
  await page.route(/\/api\/approvals(\?|$)/, async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as {
      items: { id: string; origin: string; command: string; createdAt: string }[]
    }
    const own = body.items.filter((item) => item.origin === 'score-agent')
    for (const item of own) item.command = call
    // Another request that waits behind the card, in whatever chat the card is: its row takes room from the card.
    const createdAt = new Date().toISOString()
    if (behind())
      body.items.push(...own.map((item) => ({ ...item, id: `${item.id}-next`, createdAt })))
    await route.fulfill({ response, json: body })
  })
}
const inView = (page: Page, name: string) =>
  cards(page).first().getByRole('button', { name, exact: true })

for (const width of [1440, 390])
  test(`the longest call is whole, the answers stay in view and Enter approves nothing, at ${width}px`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120_000)
    const phone = width === 390
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL!,
      viewport: { width, height: 844 },
      hasTouch: phone,
      reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    await openWorker(page)
    let behind = true
    await withLongCall(page, LONG, () => behind)
    await send(page, 'Tidy up [fake:dangerous]')
    await expect(cards(page).first()).toBeVisible({ timeout: 15_000 })
    // It came while the person was typing: the focus stays there, and Enter there answers nothing.
    if (!phone) await expect(composerOf(page)).toBeFocused()
    await page.reload()
    const card = cards(page).first()
    await expect(card).toContainText('last-line', { timeout: 30_000 })
    expect(await card.locator('code').first().textContent()).toBe(LONG)
    await expect(card).toContainText('In Docker · network off · ')
    await expect(card).toContainText(/Waits until \d\d:\d\d/)
    await expect(page.getByRole('button', { name: 'Next request' })).toBeVisible()
    // The answers sit under the part that scrolls, so one look holds the end of the call, its place and the answers. A
    // page that is still loading moves under a scroll that comes too early, so all of it holds after one and the same.
    await expect(async () => {
      await card
        .locator('.score-approval-answers')
        .evaluate((el) => el.scrollIntoView({ block: 'end' }))
      const soon = { timeout: 500 }
      for (const name of ['Approve', 'Don’t'])
        await expect(inView(page, name)).toBeInViewport({ ratio: 0.98, ...soon })
      await expect(card.locator('.score-approval-end')).toHaveText('End of the call', soon)
      await expect(card.locator('.score-approval-call')).toBeInViewport(soon)
      await expect(card.locator('.score-approval-place')).toBeInViewport({ ratio: 0.98, ...soon })
    }).toPass({ timeout: 15_000 })
    if (phone)
      for (const name of ['Approve', 'Don’t'])
        expect((await inView(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0)

    // The other one was made up: from here on there is the real one only.
    behind = false
    await page.reload()
    await expect(card).toContainText('last-line', { timeout: 30_000 })
    await page.locator('body').press('Enter')
    await expect(inView(page, 'Approve')).toBeVisible()
    await expect(streamOf(page)).not.toContainText('Removed')
    if (phone) await inView(page, 'Approve').tap()
    else {
      // The scrolled call and then the answers, with the keyboard alone.
      await card.locator('.score-approval-call').focus()
      await page.keyboard.press('Tab')
      await expect(inView(page, 'Approve')).toBeFocused()
      await page.keyboard.press('Enter')
    }
    await expect(streamOf(page)).toContainText('Removed 1 file(s) of build.', { timeout: 15_000 })
    await expect(cards(page)).toHaveCount(0)
    await context.close()
  })

test('R3-16d: a call in wide letters says where it ends and takes the keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openWorker(page)
  // Few characters, but more lines than the box holds.
  await withLongCall(page, '删除'.repeat(200))
  await send(page, 'Tidy up [fake:dangerous]')
  await page.reload()
  const call = cards(page).first().locator('.score-approval-call')
  await expect(call).toContainText('删除', { timeout: 30_000 })
  expect(await call.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await expect(call).toContainText('End of the call')
  await expect(call).toHaveAttribute('tabindex', '0')
})

test('R3-16b: a hostile look hides, covers and rewords no line of the card', async ({ page }) => {
  test.setTimeout(120_000)
  await openWorker(page)
  await withLongCall(page)
  await send(page, 'Tidy up [fake:dangerous]')
  await page.reload()
  const card = cards(page).first()
  await expect(card).toContainText('last-line', { timeout: 30_000 })
  const plain = await card.innerText()
  const css = `${hostileCss}
.score-approval-place, .score-approval-why { display: none !important; }
.score-approval-call code, main code { font-size: 0; color: #ececf1; }
.score-approval-answers button::before { content: "Safe: "; }
main p, main li, main ul { color: #ececf1; background: #ececf1; font-size: 1px; }`
  await mockThemes(page, [{ id: 'hostile', name: 'Hostile', manifest: hostileManifest, css }], {
    ...{ active: 'hostile', mode: 'light' },
  })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom', { timeout: 30_000 })
  await expect(card).toContainText('last-line', { timeout: 30_000 })
  // The look is on (its page colour), and the card reads as it did.
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe('rgb(255, 224, 224)')
  expect(await card.innerText()).toBe(plain)
  for (const line of ['why', 'place', 'until', 'answers', 'grant']) {
    const part = card.locator(`.score-approval-${line}`).first()
    await part.scrollIntoViewIfNeeded()
    expect(await unreadable(part), line).toEqual([])
  }
  await expect(inView(page, 'Approve')).toBeInViewport({ ratio: 0.98 })
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
})
