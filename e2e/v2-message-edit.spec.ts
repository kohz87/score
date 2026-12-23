import { expect, test, type Page } from '@playwright/test'
import {
  clickAction,
  composerOf,
  makeRoom,
  messageWith,
  openBoldRoomById,
  say,
  streamOf,
} from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U1-19 (owner: "when editing, can we edit on that entry directly instead of using the main chat bar below?"): the
// message is its own text box, on a computer and on a phone, against the real fake server.

const sizes = [
  { at: 'computer', viewport: { width: 1440, height: 900 }, touch: false },
  { at: 'phone', viewport: { width: 390, height: 844 }, touch: true },
] as const

const boxOf = (page: Page) => page.getByRole('textbox', { name: 'Your message' })
/** Sends by the button, since Enter makes a line on a phone, and waits for the answer. */
async function ask(page: Page, text: string) {
  const answers = streamOf(page).getByText('I have reviewed the room context')
  const before = await answers.count()
  await composerOf(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(answers).toHaveCount(before + 1, { timeout: 40_000 })
  await expect(streamOf(page).getByRole('button', { name: /^Stop reply/ })).toHaveCount(0)
  return messageWith(page, text)
}
const scrollTop = (page: Page) => streamOf(page).evaluate((stream) => stream.scrollTop)
const lines = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => `Line ${i + 1} of ${tag}`).join('\n\n')

for (const { at, viewport, touch } of sizes)
  test.describe(at, () => {
    test.use({ reducedMotion: 'reduce', viewport, hasTouch: touch, isMobile: touch })
    test.beforeEach(async ({ page }) => pair(page))

    test('the message turns into a text box in its place and nothing jumps', async ({ page }) => {
      test.setTimeout(120_000)
      const room = await makeRoom(page, 'edt')
      await openBoldRoomById(page, room.id)
      const stamp = Date.now()
      const mine = await ask(page, lines(touch ? 2 : 4, `the first message ${stamp}`))
      await ask(page, lines(24, `a long one ${stamp}`))
      await composerOf(page).fill('A draft of mine')
      const words = (await mine.locator('.chat-text').boundingBox())!
      await clickAction(mine, 'Edit message from You')
      const box = boxOf(page)
      await expect(box).toBeFocused()
      const opened = (await box.boundingBox())!
      expect(opened.width).toBeGreaterThanOrEqual(words.width)
      expect(opened.height).toBeGreaterThanOrEqual(words.height - 1)
      const caret = () =>
        box.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.value.length])
      expect((await caret())[0]).toBe((await caret())[1])

      // Another edit and an answer coming in leave the box where it is.
      const top = await scrollTop(page)
      const place = (await box.boundingBox())!.y
      const answers = streamOf(page).getByRole('article', { name: /^Message from (?!You)/ })
      const before = await answers.count()
      await say(page, room.id, `From another window ${stamp}`)
      await expect(answers).toHaveCount(before + 1, { timeout: 40_000 })
      await expect(streamOf(page).getByRole('button', { name: /^Stop reply/ })).toHaveCount(0, {
        timeout: 40_000,
      })
      expect(await scrollTop(page)).toBe(top)
      expect(Math.abs((await box.boundingBox())!.y - place)).toBeLessThanOrEqual(1)

      // It grows with the text, in place, and closes without moving the chat.
      await box.press('End')
      await box.press('Shift+Enter')
      await box.pressSequentially('and one more')
      const grown = (await box.boundingBox())!
      expect(grown.height).toBeGreaterThanOrEqual(opened.height)
      expect(Math.abs(grown.y - place)).toBeLessThanOrEqual(1)
      await box.press('Escape')
      const question = page.getByRole('alertdialog', { name: 'Throw your changes away?' })
      await expect(question.getByRole('button', { name: 'Keep editing' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(box).toBeFocused()
      await expect(box).toHaveValue(/and one more$/)
      await box.press('Escape')
      await question.getByRole('button', { name: 'Throw away' }).click()
      await expect(box).toHaveCount(0)
      await expect(mine.getByRole('button', { name: 'Edit message from You' })).toBeFocused()
      expect(await scrollTop(page)).toBe(top)
      await expect(composerOf(page)).toHaveValue('A draft of mine')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        viewport.width,
      )
    })

    test('the only message of a chat: a failed send keeps the text there, and the next try sends it', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const room = await makeRoom(page, 'edt')
      await openBoldRoomById(page, room.id)
      const stamp = Date.now()
      const mine = await ask(page, `Only one ${stamp}`)
      await clickAction(mine, 'Edit message from You')
      const box = boxOf(page)
      const text = `Only one, corrected ${stamp}`
      await box.fill(text)
      let refuse = true
      await page.route('**/api/rooms/*/messages', (route) =>
        refuse && route.request().method() === 'POST' ? route.abort() : route.fallback(),
      )
      await page.getByRole('button', { name: 'Save and send' }).click()
      // The chat has no message left now; the text still has its place in it.
      await expect(streamOf(page).getByRole('alert')).toContainText('Couldn’t send the message')
      await expect(box).toHaveValue(text)
      await expect(streamOf(page).getByText(/The old message is hidden already/)).toBeVisible()
      refuse = false
      await page.getByRole('button', { name: 'Save and send' }).click()
      const corrected = messageWith(page, text)
      await expect(corrected.getByRole('group', { name: 'Message versions' })).toContainText(
        'Version 2 of 2',
      )
      await expect(box).toHaveCount(0)
      await expect(corrected).toHaveCount(1)
    })

    test('one edit at a time, and another chat and back keep its text', async ({ page }) => {
      test.setTimeout(120_000)
      const room = await makeRoom(page, 'edt')
      const other = await makeRoom(page, 'edt')
      await openBoldRoomById(page, room.id)
      const stamp = Date.now()
      const one = await ask(page, `Number one ${stamp}`)
      const two = await ask(page, `Number two ${stamp}`)
      await clickAction(one, 'Edit message from You')
      const box = boxOf(page)
      await box.fill('Kept words')
      await clickAction(two, 'Edit message from You')
      await page.getByRole('button', { name: 'Go back to it' }).click()
      await expect(box).toBeFocused()
      await expect(box).toHaveValue('Kept words')
      // Within the app, without loading the page again.
      const visit = (id: string) =>
        page.evaluate((to) => {
          history.pushState({}, '', `/b?room=${to}`)
          dispatchEvent(new PopStateEvent('popstate'))
        }, id)
      await visit(other.id)
      await expect(box).toHaveCount(0)
      await visit(room.id)
      await expect(box).toHaveValue('Kept words')
      await expect(box).not.toBeFocused()
      await clickAction(
        page.locator('.bold-message', { hasText: `Number two ${stamp}` }),
        'Edit message from You',
      )
      await page.getByRole('button', { name: 'Throw away and edit this one' }).click()
      await expect(box).toHaveCount(1)
      await expect(box).toHaveValue(`Number two ${stamp}`)
    })
  })

test.describe('phone keyboard', () => {
  const KEYBOARD = 336
  test.use({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  test('the text and both buttons stay above it, however long the message is', async ({ page }) => {
    test.setTimeout(120_000)
    await pair(page)
    const room = await makeRoom(page, 'edt')
    await openBoldRoomById(page, room.id)
    await composerOf(page).fill('A draft of mine')
    const text = `${lines(30, 'a long message')} ${'w'.repeat(120)}`
    await say(page, room.id, text)
    const mine = messageWith(page, 'Line 30 of a long message')
    await expect(mine).toBeVisible()
    await expect(streamOf(page).getByText('I have reviewed the room context')).toBeVisible({
      timeout: 40_000,
    })
    await expect(streamOf(page).getByRole('button', { name: /^Stop reply/ })).toHaveCount(0)
    await mine.getByRole('button', { name: 'Edit message from You' }).click()
    const box = boxOf(page)
    await expect(box).toBeFocused()
    // As a phone's browser tells it: the keyboard covers the page, which keeps its size.
    await page.evaluate((covered) => {
      const height = window.innerHeight - covered
      Object.defineProperty(window.visualViewport, 'height', {
        configurable: true,
        get: () => height,
      })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    }, KEYBOARD)
    const line = viewport - KEYBOARD
    const bottom = async (name: string) => {
      const at = (await page.getByRole('button', { name, exact: true }).boundingBox())!
      return at.y + at.height
    }
    await expect.poll(() => bottom('Save and send')).toBeLessThanOrEqual(line)
    expect(await bottom('Cancel')).toBeLessThanOrEqual(line)
    const shown = (await box.boundingBox())!
    expect(shown.y).toBeGreaterThan(0)
    expect(shown.height).toBeGreaterThan(70)
    // The caret is at the end of the text, and that end is what shows.
    const hiddenBelow = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
    await expect.poll(hiddenBelow).toBeLessThanOrEqual(1)
    // Enter makes a line here; what is asked stays in sight too.
    await box.press('Enter')
    await box.pressSequentially('one more line')
    await expect(box).toHaveValue(/\none more line$/)
    expect(await bottom('Save and send')).toBeLessThanOrEqual(line)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    expect(
      await streamOf(page).evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0)
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(await bottom('Throw away')).toBeLessThanOrEqual(line)
    // The message box gave its place to the text; without the keyboard it is there as it was.
    await expect(composerOf(page)).toBeHidden()
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', {
        configurable: true,
        get: () => window.innerHeight,
      })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await expect(composerOf(page)).toBeVisible()
    await expect(composerOf(page)).toHaveValue('A draft of mine')
  })
  const viewport = 844
})
