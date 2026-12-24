import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { pair } from './pair.ts'

// RT.U4-13: an agent beside the files, in the server as it runs, with the sample's fake team. SCORE_CODE_OUT=<folder> keeps
// the pictures.

test.describe.configure({ mode: 'serial' })
test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })
const out = process.env.SCORE_CODE_OUT
const FEED = 'apps/server/src/rooms/feed.ts'
const PROJECT = '/b/code/project%3Asample-score'
const OPEN = `${PROJECT}?path=${encodeURIComponent(FEED)}`

/** What the file holds at the start, whatever an earlier spec left in it. */
const BEGIN = `import { db } from '../db'

// Live activity feed for a room.
export async function loadFeed(roomId: string, since: number) {
  const rows = await db.events.where({ roomId }).above(since)
  return rows.sort((a, b) => a.at - b.at || a.seq - b.seq)
}
`

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true })
const text = (page: Page) => page.getByRole('textbox', { name: `Text of ${FEED}` })
const box = (page: Page) => page.getByRole('combobox', { name: /^Message / })
const chips = (page: Page) => page.getByRole('list', { name: 'Goes along with your message' })
const change = (page: Page) => page.getByRole('region', { name: 'Changed files' }).last()
const onDisk = async (page: Page) =>
  (await page.request.get(`/api/code/folders/project%3Asample-score/file?path=${encodeURIComponent(FEED)}`)).text() // prettier-ignore
const agentIs = (page: Page, id: string) =>
  page.getByRole('combobox', { name: 'Agent', exact: true }).selectOption(id)
async function chooseLines(page: Page, from: number, to: number) {
  const line = (n: number) => page.locator('.cm-content .cm-line').nth(n - 1)
  await line(from).click({ position: { x: 2, y: 6 } })
  await page.keyboard.press('Home')
  await page.keyboard.down('Shift')
  for (let n = from; n < to; n++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.up('Shift')
}
/** Between a name and its answer, and between the actions of a message and what comes under them, in px. */
const room = (page: Page) =>
  page.locator('.bold-stream').evaluate((stream) => {
    const top = (one: Element) => one.getBoundingClientRect().top
    const end = (one: Element) => one.getBoundingClientRect().bottom
    const all = [...stream.querySelectorAll('.bold-message:has(.chat-message:not(.chat-message--you, .bold-shared) .chat-message-parts > *)')] // prettier-ignore
    const under = [...stream.querySelectorAll('.bold-message > .bold-acts')].flatMap((bar) => {
      const next = bar.parentElement!.nextElementSibling
      return bar.checkVisibility() && next?.checkVisibility() ? [top(next) - end(bar)] : []
    })
    return {
      figures: stream.querySelectorAll('.chat-speed, .bold-reply-model').length,
      far: all.flatMap((one) => {
        const first = one.querySelector('.chat-message-parts > *')!
        const px = Math.round(top(first) - end(one.querySelector('.chat-message-meta > strong')!))
        return px <= 12
          ? []
          : [`${px} px over ${first.className}: ${one.textContent!.slice(0, 60)}`]
      }),
      under,
    }
  })
/** Until then the last card is the one of the answer before. */
const answered = (page: Page) => expect(button(page, 'Stop')).toHaveCount(0, { timeout: 40_000 })
async function look(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  const { width } = page.viewportSize()!
  const found = await page.evaluate(() => {
    const wide = [...document.querySelectorAll<HTMLElement>('.code-agent, .code-agent-stream, .chat-composer-box, .code-bar')] // prettier-ignore
    return {
      page: document.documentElement.scrollWidth,
      cut: wide.filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => one.className),
    }
  })
  if (out) await page.screenshot({ path: join(out, `${name}.png`) })
  expect(found.page, name).toBeLessThanOrEqual(width)
  expect(found.cut, name).toEqual([])
}

test('asked from Code, builder writes the open file; its lines are marked, shown, and undone', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await pair(page, 'samples')
  await page.goto(OPEN)
  await expect(text(page)).toBeVisible()
  // The first time it is the agent that is shown.
  await expect(button(page, 'Agent')).toHaveAttribute('aria-pressed', 'true')
  await agentIs(page, 'builder')
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(BEGIN)
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => onDisk(page)).toBe(BEGIN)
  await expect(chips(page)).toContainText('feed.ts')
  await chooseLines(page, 4, 6)
  await button(page, 'Ask about lines 4–6').click()
  await expect(box(page)).toBeFocused()
  await expect(chips(page)).toContainText('lines 4–6')
  const before = await onDisk(page)
  await page.keyboard.insertText('Make this simpler')
  await page.keyboard.press('Enter')
  const mine = page.locator('.chat-code-about').last()
  await expect(mine).toContainText('lines 4–6')
  // Its name stands on the file while it works.
  await expect(page.locator('.code-here')).toContainText('builder', { timeout: 20_000 })
  await expect.poll(() => onDisk(page), { timeout: 30_000 }).not.toBe(before)
  await expect(page.locator('.cm-fresh').first()).toBeVisible()
  await expect(change(page).getByText('Changed 1 file')).toBeVisible({ timeout: 40_000 })
  await change(page)
    .getByRole('button', { name: /^feed\.ts/ })
    .click()
  const shown = page.getByRole('region', { name: `What was changed in ${FEED}` })
  await expect(shown).toContainText('inOrder')
  // The agent wrote the whole file; what is different is the comment, a new function with its empty line, and one line.
  const lines = (kind: string) => shown.locator(`[data-kind="${kind}"]`)
  await expect(lines('del')).toHaveCount(2)
  await expect(lines('add')).toHaveCount(4)
  await expect(lines('same')).toHaveCount(5)
  await expect(change(page).getByRole('button', { name: /^feed\.ts/ })).toContainText('+4')
  await expect(change(page).getByRole('button', { name: /^feed\.ts/ })).toContainText('−2')
  await button(page, 'Back to editor').click()
  await change(page).getByRole('button', { name: 'Undo' }).click()
  await expect(change(page).getByText('Changes undone')).toBeVisible()
  expect(await onDisk(page)).toBe(before)
  await expect(page.locator('.cm-fresh')).toHaveCount(0)

  // The same talk under Chats, with what went along.
  await page.getByRole('link', { name: 'Open in Chats' }).click()
  await expect(page).toHaveURL(/with=builder/)
  await expect(page.locator('.chat-code-about').last()).toContainText('lines 4–6')
})

test('a text that isn’t saved is never written over by the agent', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await pair(page, 'samples')
  await page.goto(OPEN)
  await agentIs(page, 'builder')
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('// not saved yet\n')
  await expect(page.getByText('The agent sees the saved file.')).toBeVisible()
  const before = await onDisk(page)
  await box(page).fill('Make the order plain')
  await box(page).press('Enter')
  await expect.poll(() => onDisk(page), { timeout: 30_000 }).not.toBe(before)
  await expect(page.getByText('builder changed this file since you opened it.')).toBeVisible()
  await expect(text(page)).toContainText('// not saved yet')
  await answered(page)
  await expect(change(page).getByText('Changed 1 file')).toBeVisible()
  await change(page).getByRole('button', { name: 'Undo' }).click()
  await expect(change(page).getByText('Changes undone')).toBeVisible()
  expect(await onDisk(page)).toBe(before)
  await expect(text(page)).toContainText('// not saved yet')
})

for (const [width, height, scheme] of [
  [390, 844, 'light'],
  [1000, 800, 'light'],
  [1440, 900, 'light'],
  [1920, 1080, 'light'],
  [1440, 900, 'dark'],
] as const)
  test(`the agent’s part at ${width} px, ${scheme}`, async ({ page }) => {
    test.setTimeout(120_000)
    const of = (name: string) => `agent-${name}-${width}-${scheme}`
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme: scheme })
    await pair(page, 'samples')
    // In the sample reviewer has only a folder of its own, so that it may only read this one is said here.
    await page.route(/\/api\/code\/folders\/[^/]+\/agents$/, (route) =>
      route.fulfill({
        json: {
          agents: [
            { agentId: 'builder', can: 'write' },
            { agentId: 'reviewer', can: 'read' },
          ],
        },
      }),
    )
    await page.goto(OPEN)
    await expect(text(page)).toBeVisible()
    const sheet = await button(page, 'Agent · Git').isVisible()
    expect(sheet).toBe(width <= 1000)
    const open = async () => {
      if (sheet) await button(page, 'Agent · Git').click()
    }
    const close = async () => {
      if (sheet) await page.getByRole('dialog', { name: 'Agent and Git' }).getByRole('button', { name: 'Close' }).click() // prettier-ignore
    }
    await look(page, of('1-file'))
    await open()
    await agentIs(page, 'builder')
    await expect(change(page)).toBeVisible()
    await look(page, of('2-talk'))
    await button(page, /^Model and effort of builder/).click()
    await look(page, of('3-model'))
    await page.keyboard.press('Escape')
    await close()
    await chooseLines(page, 4, 5)
    await look(page, of('4-lines'))
    await button(page, 'Ask about lines 4–5').click()
    await expect(box(page)).toBeFocused()
    await look(page, of('5-asking'))
    await button(page, 'Explain lines 4–5').click()
    await expect(button(page, 'Stop')).toBeVisible()
    await look(page, of('6-works'))
    await answered(page)
    await change(page).getByRole('button', { name: 'Redo' }).click()
    await change(page)
      .getByRole('button', { name: /^feed\.ts/ })
      .click()
    await expect(page.getByRole('region', { name: `What was changed in ${FEED}` })).toBeVisible()
    // The row of actions under it, too.
    if (!sheet) await page.locator('.bold-acts').filter({ visible: true }).first().evaluate((one) => one.scrollIntoView({ block: 'center' })) // prettier-ignore
    await look(page, of('7-changes'))
    if (!sheet) {
      // The answer with the card has the focus, so its actions are shown over the next message.
      const { far, under, figures } = await room(page)
      expect(figures).toBeGreaterThan(0)
      expect(far).toEqual([])
      expect(under.length).toBeGreaterThan(0)
      expect(Math.min(...under)).toBeGreaterThanOrEqual(10)
    }
    await button(page, 'Back to editor').click()
    await expect(page.locator('.cm-fresh').first()).toBeVisible()
    await open()
    await look(page, of('8-marked'))
    await change(page).getByRole('button', { name: 'Undo' }).click()
    await expect(change(page).getByText('Changes undone')).toBeVisible()
    await agentIs(page, 'reviewer')
    await look(page, of('9-reviewer'))
    await button(page, 'Git').click()
    await look(page, of('10-git'))
    await button(page, 'Agent').click()
    // The same answers in Chats, as narrow as they get.
    await agentIs(page, 'builder')
    await page.getByRole('link', { name: 'Open in Chats' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.bold-stream .bold-message').first()).toBeVisible()
    const { far, figures } = await room(page)
    expect(figures).toBeGreaterThan(0)
    expect(far).toEqual([])
  })
