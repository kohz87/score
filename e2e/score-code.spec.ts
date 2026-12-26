import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  composerOf,
  makeDirectChat,
  messageWith,
  postToChat,
  streamOf,
} from './bold-chat-helpers.ts'
import { settle } from './page-reach-helpers.ts'
import { makeWorker, send } from './score-worker.ts'
import { openSearch } from './shell.ts'

// RT.U1-25: long code in a chat folds. On the server of Score's own agents: `[fake:code]` writes 84 lines, six at a time.
// SCORE_CODE_OUT=<folder> also takes a picture of each state.
const out = process.env.SCORE_CODE_OUT

async function openChat(page: Page) {
  const id = await makeWorker(page)
  const chat = await makeDirectChat(page, id, 'Long code')
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  return { id, chat }
}
const block = (page: Page) => streamOf(page).locator('.chat-code').last()
const fold = (page: Page) => block(page).locator('.chat-code-fold')
const top = async (target: Locator) => (await target.boundingBox())!.y
const distance = (page: Page) =>
  streamOf(page).evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
/** The lines of the code that can be seen in its window, from 1. */
const seen = (page: Page) =>
  block(page)
    .locator('pre')
    .evaluate((pre) => {
      const style = getComputedStyle(pre)
      const row = parseFloat(style.lineHeight)
      const first = Math.round(pre.scrollTop / row) + 1
      const room = pre.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      return [first, first + Math.round(room / row) - 1]
    })
const picture = async (page: Page, name: string) => {
  if (out) await page.screenshot({ path: `${out}/${name}.png` })
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`at ${width} px long code grows in its window, opens and folds without moving the reader`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await openChat(page)
    await send(page, 'Write code [fake:code]')
    // The last lines, and the chat stays at its end. In one look: on a slow computer the code is whole before a second one.
    const writing = await page.waitForFunction(
      () => {
        const stream = document.querySelector('#bold-room-stream')!
        const block = [...stream.querySelectorAll('.chat-code')].at(-1)
        const label = block?.querySelector('.chat-code-fold')?.textContent ?? ''
        if (!/^Writing · [3-7]\d lines, show all$/.test(label)) return null
        const pre = block!.querySelector('pre')!
        return {
          under: pre.scrollHeight - pre.scrollTop - pre.clientHeight,
          first: Math.round(pre.scrollTop / parseFloat(getComputedStyle(pre).lineHeight)) + 1,
          left: stream.scrollHeight - stream.scrollTop - stream.clientHeight,
        }
      },
      null,
      { timeout: 20_000 },
    )
    const { under, first, left } = (await writing.jsonValue())!
    expect(under).toBeLessThanOrEqual(1)
    expect(first).toBeGreaterThan(16)
    expect(left).toBeLessThanOrEqual(1)
    await picture(page, `writing-${width}`)
    await expect(fold(page)).toHaveText('Show all 84 lines', { timeout: 20_000 })
    await expect(fold(page)).toHaveAttribute('aria-expanded', 'false')
    expect(await seen(page)).toEqual([1, 10])
    await settle(page)
    expect(await distance(page)).toBeLessThanOrEqual(1)
    await picture(page, `folded-${width}`)

    // One line of the block's own: as wide as it, its words under the code.
    const box = (await fold(page).boundingBox())!
    const around = (await block(page).boundingBox())!
    expect(Math.abs(box.width - around.width)).toBeLessThanOrEqual(2)
    if (width === 390) expect(box.height).toBeGreaterThanOrEqual(44)

    // By keyboard: the head stays where it is, at the end of the chat too, and the button keeps the focus.
    const head = block(page).locator('.chat-code-head')
    await fold(page).focus()
    await settle(page)
    const before = await top(head)
    await page.keyboard.press('Enter')
    await expect(fold(page)).toHaveText('Show less')
    await settle(page)
    expect(Math.abs((await top(head)) - before)).toBeLessThanOrEqual(1)
    await expect(fold(page)).toBeFocused()
    await picture(page, `open-${width}`)

    // From far down, where the head is out of view, it comes back.
    await streamOf(page).evaluate((el, down) => el.scrollBy(0, down), before - 60)
    await block(page)
      .locator('pre')
      .evaluate((pre) => pre.scrollTo(0, pre.scrollHeight))
    await streamOf(page).evaluate((el) => {
      const code = el.querySelector('.chat-code:last-of-type')!
      el.scrollTop += code.getBoundingClientRect().top - el.getBoundingClientRect().top + 120
    })
    await settle(page)
    await fold(page).press('Enter')
    await expect(fold(page)).toHaveText('Show all 84 lines')
    await settle(page)
    const view = (await streamOf(page).boundingBox())!
    expect(await top(head)).toBeGreaterThanOrEqual(view.y)
    expect(await top(head)).toBeLessThan(view.y + view.height)
    await expect(fold(page)).toBeFocused()
    expect(await seen(page)).toEqual([1, 10])
    // Nothing fell back open once the scrolling was over.
    await expect(fold(page)).toHaveText('Show all 84 lines')
  })

test('after folding from far down the head stays in view when another chat asks and something small changes below', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const other = await makeWorker(page)
  const asks = await makeDirectChat(page, other, 'Asks something')
  await openChat(page)
  await send(page, 'Write code [fake:code]')
  await expect(fold(page)).toHaveText('Show all 84 lines', { timeout: 20_000 })
  await fold(page).click()
  await expect(fold(page)).toHaveText('Show less')
  const head = block(page).locator('.chat-code-head')
  await settle(page)
  await head.evaluate((one) => {
    const stream = one.closest('#bold-room-stream')!
    stream.scrollTop += one.getBoundingClientRect().top - stream.getBoundingClientRect().top + 120
  })
  await settle(page)
  await fold(page).press('Enter')
  await expect(fold(page)).toHaveText('Show all 84 lines')
  await settle(page)
  // Near the end, but not on it: the chat took this for "at the end" and went there at the next change.
  expect(await distance(page)).toBeGreaterThan(1)
  expect(await distance(page)).toBeLessThan(80)
  const before = await top(head)
  // In the whole run other tests' agents ask all the time, and each request moved this chat to its end.
  const waiting = page.getByRole('combobox', { name: 'Chat' }).locator('option', {
    hasText: `Worker ${other.slice(-4)} · needs you`,
  })
  await postToChat(page, asks.roomId, asks.id, 'Tidy up [fake:dangerous]')
  await expect(waiting).toHaveCount(1, { timeout: 20_000 })
  await settle(page)
  expect(Math.abs((await top(head)) - before)).toBeLessThanOrEqual(1)
  const room = () => streamOf(page).evaluate((el) => el.clientHeight)
  const tall = await room()
  await composerOf(page).fill('One\nTwo\nThree')
  await expect.poll(room).toBeLessThan(tall)
  await settle(page)
  expect(Math.abs((await top(head)) - before)).toBeLessThanOrEqual(1)
})

test('a block opened in one chat is still open after a visit to another; find and search open it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // The chats of one agent stand in one conversation: another agent's is another one. Made first: pairing loads the page.
  const other = await makeWorker(page)
  const { id, chat } = await openChat(page)
  await send(page, 'Write code [fake:code]')
  await expect(fold(page)).toHaveText('Show all 84 lines', { timeout: 20_000 })
  await fold(page).click()
  const elsewhere = await makeDirectChat(page, other, 'Another chat', 'Hello there')
  const go = (agent: string, chatId: string) =>
    page.evaluate((to) => {
      history.pushState(null, '', to)
      dispatchEvent(new PopStateEvent('popstate', { state: null }))
    }, `/b?with=${agent}&chat=${chatId}`)
  await go(other, elsewhere.id)
  await expect(messageWith(page, 'Hello there').first()).toBeVisible()
  await expect(streamOf(page).locator('.chat-code')).toHaveCount(0)
  await go(id, chat.id)
  await expect(fold(page)).toHaveText('Show less')
  await fold(page).click()
  await expect(fold(page)).toHaveText('Show all 84 lines')

  // The browser's own find scrolls the window to what it found: the block opens there.
  const line = (text: string) =>
    block(page)
      .locator('pre')
      .evaluate((pre, words) => {
        const row = parseFloat(getComputedStyle(pre).lineHeight)
        const at = pre.textContent!.split('\n').findIndex((one) => one.includes(words)) * row
        return at >= pre.scrollTop && at + row <= pre.scrollTop + pre.clientHeight
      }, text)
  // (window.find finds without scrolling when no window is drawn, so the scrolling is done as the browser does it.)
  await block(page)
    .locator('.tok-string', { hasText: "'Stop 61'" })
    .evaluate((found) => found.scrollIntoView({ block: 'center' }))
  await expect(fold(page)).toHaveText('Show less')
  expect(await line("'Stop 61'")).toBe(true)
  await fold(page).click()
  await expect(fold(page)).toHaveText('Show all 84 lines')

  // Score's search.
  await openSearch(page)
  await page.getByRole('combobox', { name: 'Search or run a command' }).fill('Stop 57')
  const message = page.getByRole('group', { name: 'Messages' }).getByRole('option')
  await message.filter({ hasText: 'Stop 57' }).first().click()
  await expect(fold(page)).toHaveText('Show less')
  await expect.poll(() => line("'Stop 57'")).toBe(true)
  await expect(block(page).locator('.tok-string', { hasText: "'Stop 57'" })).toBeInViewport({
    ratio: 1,
  })
  await picture(page, 'found-1440')

  // On paper all of it, whatever is folded.
  await fold(page).click()
  await page.emulateMedia({ media: 'print' })
  await expect(fold(page)).toBeHidden()
  const [height, whole] = await block(page)
    .locator('pre')
    .evaluate((pre) => [pre.clientHeight, pre.scrollHeight])
  expect(height).toBe(whole)
  expect(height).toBeGreaterThan(84 * 15)
})
