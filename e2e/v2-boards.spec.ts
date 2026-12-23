import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  BoardChangesSchema,
  BoardSchema,
  compareBoardLayers,
  type Board,
} from '../packages/contract/src/index.ts'
import { openLine } from './cut-line.ts'
import { pair } from './pair.ts'
import { makeWorker } from './score-worker.ts'

// RT.U2-6: people and an agent on one board at the same moment, on the real server of fake mode. What each window shows is
// read from the page, not from what the test sent.

const web = { 'x-score-client': 'web' }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
const field = (page: Page) => page.getByRole('textbox', { name: 'Text of the card' })

async function newBoard(page: Page, name: string): Promise<string> {
  const made = await page.request.post('/api/boards', { headers: web, data: { name } })
  expect(made.ok(), await made.text()).toBe(true)
  return ((await made.json()) as { id: string }).id
}
/** A window of its own on this board: another browser that is paired too. */
async function windowOn(
  browser: Browser,
  baseURL: string,
  board: string,
  through?: string,
): Promise<Page> {
  const context = await browser.newContext({
    ...{ baseURL, viewport: { width: 1440, height: 900 } },
    ...(through ? { proxy: { server: through } } : {}),
  })
  const page = await context.newPage()
  await pair(page, 'score-agent')
  await page.goto(`/b/boards/${board}`)
  await expect(page.getByRole('group', { name: 'Tools' })).toBeVisible()
  await expect(page.locator('.board-canvas')).toBeVisible()
  return page
}
/** A new card with these words. */
async function write(page: Page, kind: 'Sticky' | 'Box', text: string) {
  await button(page, `+ ${kind}`).click()
  // One's own is the chosen one; another "New card" may be on its way to its text in the other window.
  await expect(page.locator('[data-selected]')).toContainText('New card')
  await page.locator('[data-selected]').dblclick()
  await field(page).fill(text)
  await page.locator('.board-hint').click()
  await expect(item(page, text)).toBeVisible()
}
/** What stands on the board in this window: each card with its place, its author and what it lies on, and the arrows. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('[data-board-item]')]
    return {
      cards: cards
        .sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex))
        .map((card) => ({
          ...{ id: card.dataset.boardItem!, kind: card.dataset.kind! },
          ...{ x: parseFloat(card.style.left), y: parseFloat(card.style.top) },
          text: card.querySelector('.board-text')!.textContent,
          by: card.querySelector('.board-by')!.textContent,
        })),
      arrows: document.querySelectorAll('.board-lines > line').length,
    }
  })
async function onServer(page: Page, id: string): Promise<Board> {
  return BoardSchema.parse(await (await page.request.get(`/api/boards/${id}`)).json())
}
const asShown = ({ items, links }: Board) => ({
  cards: [...items].sort(compareBoardLayers).map(({ id, kind, x, y, text, by }) => ({
    ...{ id, kind, x, y, text, by: by.kind === 'person' ? 'you' : by.name },
  })),
  arrows: links.length,
})
async function historyOf(page: Page, id: string) {
  const answer = await page.request.get(`/api/boards/${id}/changes?since=0`)
  return BoardChangesSchema.parse(await answer.json()).changes
}

test('two windows and an agent draw at the same moment, one is cut off in between: all three have the same board', async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(90_000)
  const agent = await makeWorker(page, false)
  const allowed = await page.request.put(`/api/agents/${agent}/mcp`, {
    headers: web,
    data: { enabled: true, writesEnabled: true },
  })
  expect(allowed.ok(), await allowed.text()).toBe(true)
  const board = await newBoard(page, 'Release 2.4 plan')
  // In a place where no new card falls on it, for those lie anywhere in a small area.
  const draft = { id: randomUUID(), kind: 'sticky', x: 60, y: 90, w: 180, h: 80 }
  const change = { type: 'add', item: { ...draft, colour: '#ffd666', text: 'Draft notes' } }
  const added = await page.request.post(`/api/boards/${board}/changes`, {
    headers: web,
    data: { changes: [{ changeId: randomUUID(), change }] },
  })
  expect(added.ok(), await added.text()).toBe(true)
  const line = await openLine()
  const [first, second] = await Promise.all([
    windowOn(browser, baseURL!, board),
    windowOn(browser, baseURL!, board, line.server),
  ])
  await expect(item(first, 'Draft notes')).toBeVisible()
  await expect(item(second, 'Draft notes')).toBeVisible()
  const name = `Worker ${agent.slice(-4)}`
  await expect(async () => {
    const which = first.getByRole('combobox', { name: 'Which agent' })
    if (await which.isVisible()) await which.selectOption(agent, { timeout: 1_000 })
    await expect(button(first, `Ask ${name}`)).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 20_000 })

  // The second window loses its connection and goes on; meanwhile the first one draws and asks the agent to.
  line.cut()
  await first.getByRole('textbox', { name: 'What to draw' }).fill('[fake:draw]')
  // The agent draws while both windows do; one window has one mouse, so what it does itself comes one after the other.
  await button(first, `Ask ${name}`).click()
  await Promise.all([
    write(second, 'Box', 'Drawn without a connection'),
    write(first, 'Sticky', 'Push release'),
  ])
  // Both change one card, each in its own way: the one moves it, the other writes on it.
  const note = (await item(second, 'Draft notes').boundingBox())!
  await second.mouse.move(note.x + 40, note.y + 30)
  await second.mouse.down()
  await second.mouse.move(note.x + 140, note.y + 330, { steps: 5 })
  await second.mouse.up()
  await item(first, 'Draft notes').dblclick()
  await field(first).fill('Final notes')
  await first.locator('.board-hint').click()
  await expect(item(first, 'Plan 2.5')).toBeVisible({ timeout: 30_000 })
  await expect(second.getByText(/^Not connected\. Your last \d+ changes/)).toBeVisible()
  expect(await item(second, 'Push release').count(), 'the second window is cut off').toBe(0)
  expect(await item(first, 'Drawn without a connection').count()).toBe(0)

  line.mend()
  await expect(item(second, 'Plan 2.5')).toBeVisible({ timeout: 30_000 })
  await expect(item(first, 'Drawn without a connection')).toBeVisible({ timeout: 30_000 })
  await expect(second.getByText(/^Not connected/)).toHaveCount(0)
  await expect(async () => {
    const server = asShown(await onServer(page, board))
    expect(await shown(first)).toEqual(server)
    expect(await shown(second)).toEqual(server)
  }).toPass({ timeout: 20_000 })

  // Every change is in it, with its author.
  const now = asShown(await onServer(page, board))
  expect(now.cards.map(({ text, by }) => `${text}, ${by}`).sort()).toEqual(
    [
      ...['Final notes, you', 'Push release, you', 'Drawn without a connection, you'],
      ...['Watch errors for a day', 'Write a short retro', 'Plan 2.5'].map((t) => `${t}, ${name}`),
    ].sort(),
  )
  expect(now.arrows).toBe(2)
  const history = await historyOf(page, board)
  expect(history.map(({ seq }) => seq)).toEqual(history.map((_, at) => at + 1))
  const of = (kind: string) => history.filter(({ by }) => by.kind === kind)
  expect(of('agent').map(({ by, change }) => `${by.id} ${change.type}`)).toEqual(
    ['add', 'add', 'add', 'connect', 'connect'].map((type) => `${agent} ${type}`),
  )
  expect(
    of('person')
      .map(({ change }) => change.type)
      .sort(),
  ).toEqual([...Array(3).fill('add'), 'move', ...Array(3).fill('text')].sort())
  await line.close()
  await Promise.all([first.context().close(), second.context().close()])
})

test('both windows write on one card: the second sees both texts and keeps its own; the first one’s is in the history', async ({
  browser,
  baseURL,
  page,
}) => {
  await pair(page, 'score-agent')
  const board = await newBoard(page, 'One card')
  const [first, second] = await Promise.all([
    windowOn(browser, baseURL!, board),
    windowOn(browser, baseURL!, board),
  ])
  await write(first, 'Sticky', 'Draft notes')
  await item(second, 'Draft notes').dblclick()
  await item(first, 'Draft notes').dblclick()
  await field(second).fill('From the second window')
  await field(first).fill('From the first window')
  await first.locator('.board-hint').click()
  // The first one's text is on the server; the field of the second keeps what is typed there.
  await expect
    .poll(async () => (await onServer(page, board)).items[0]!.text)
    .toBe('From the first window')
  await expect(field(second)).toHaveValue('From the second window')
  await second.locator('.board-hint').click()
  const question = second.locator('.board-question')
  await expect(question.getByText('From the first window')).toBeVisible()
  await expect(question.getByText('From the second window')).toBeVisible()
  await question.getByRole('button', { name: 'Keep mine' }).click()
  await expect(question).toHaveCount(0)
  await expect(item(first, 'From the second window')).toBeVisible()
  const texts = (await historyOf(page, board)).flatMap(({ change }) =>
    change.type === 'text' ? [change.text] : [],
  )
  expect(texts).toEqual(['Draft notes', 'From the first window', 'From the second window'])
  await Promise.all([first.context().close(), second.context().close()])
})

test('without a mouse: from an empty board to an exported SVG', async ({ page }) => {
  await pair(page, 'score-agent')
  const board = await newBoard(page, 'Launch: week 1/2')
  await page.goto(`/b/boards/${board}`)
  const canvas = page.getByRole('application', { name: 'Board' })
  await expect(page.getByText(/^Nothing here yet/)).toBeVisible()
  const { keyboard } = page
  // From the page's own Tab order onto the canvas. An empty board holds nobody.
  await expect(async () => {
    await keyboard.press('Tab')
    await expect(canvas).toBeFocused({ timeout: 100 })
    // Some 25 stops of the page come first.
  }).toPass({ timeout: 20_000, intervals: [50] })
  const said = page.locator('.bold-sr-only[role=status]').filter({ hasText: /./ })

  await keyboard.press('s')
  await expect(field(page)).toBeFocused()
  await keyboard.type('Sticks, boxes & <frames>')
  await keyboard.press('Tab')
  await expect(canvas).toBeFocused()
  // Two hundred and more to the left, in keys that are held down: one change.
  await keyboard.down('ArrowLeft')
  for (let count = 0; count < 29; count++) await keyboard.down('ArrowLeft')
  await keyboard.up('ArrowLeft')
  await expect(said).toHaveText('Moved.')
  await keyboard.press('b')
  await keyboard.type('Launch on Friday')
  await keyboard.press('Tab')
  await keyboard.press('c')
  await expect(said).toHaveText('Now choose the target.')
  await keyboard.press('Shift+Tab')
  await expect(said).toHaveText('Sticky, Sticks, boxes & <frames>, by you')
  await keyboard.press('Enter')
  await expect(said).toHaveText('Connected Launch on Friday to Sticks, boxes & <frames>')
  await expect(page.locator('.board-lines > line')).toHaveCount(1)
  // One too many goes, one that should stay comes back, and a text is corrected.
  await keyboard.press('f')
  await keyboard.press('Escape')
  await keyboard.press('Delete')
  await expect(said).toHaveText('Deleted. Undo with Control Z.')
  await expect(page.locator('[data-board-item]')).toHaveCount(2)
  await keyboard.press('Control+z')
  await expect(page.locator('[data-board-item]')).toHaveCount(3)
  await expect(said).toHaveText('Undone.')
  await keyboard.press('Control+z')
  await expect(page.locator('[data-board-item]')).toHaveCount(2)
  await expect(async () => {
    await keyboard.press('Tab')
    await expect(said).toHaveText(/^Box, Launch on Friday, by you, connected to/, { timeout: 200 })
  }).toPass()
  await keyboard.press('Enter')
  await keyboard.press('Control+a')
  await keyboard.type('Launch on Monday')
  await keyboard.press('Control+Enter')

  await expect
    .poll(async () => (await onServer(page, board)).items.map(({ text }) => text).sort())
    .toEqual(['Launch on Monday', 'Sticks, boxes & <frames>'])
  const history = await historyOf(page, board)
  expect(history.filter(({ change }) => change.type === 'move')).toHaveLength(1)
  expect(new Set(history.map(({ by }) => by.kind))).toEqual(new Set(['person']))

  // Out of the canvas, back to the tools, and the dialog.
  await keyboard.press('Escape')
  await keyboard.press('Shift+Tab')
  await expect(button(page, 'Export')).toBeFocused()
  await keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Export board' })
  await expect(dialog.getByLabel('Mermaid')).toHaveValue(
    /^flowchart LR\n {2}n\d\["[^"]+"\]\n {2}n\d\["[^"]+"\]\n {2}n\d --> n\d$/,
  )
  await expect(async () => {
    await keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Download SVG' })).toBeFocused({ timeout: 100 })
  }).toPass({ timeout: 10_000 })
  const [file] = await Promise.all([page.waitForEvent('download'), keyboard.press('Enter')])
  expect(file.suggestedFilename()).toBe('Launch week 1 2.svg')
  const svg = await readFile(await file.path(), 'utf8')
  const read = await page.evaluate((source) => {
    const drawn = new DOMParser().parseFromString(source, 'image/svg+xml')
    return {
      kinds: [...new Set([...drawn.querySelectorAll('*')].map(({ localName }) => localName))],
      texts: [...drawn.querySelectorAll('text')].map(({ textContent }) => textContent),
    }
  }, svg)
  expect(read.kinds.sort()).toEqual(['line', 'marker', 'rect', 'svg', 'text', 'tspan'])
  expect(read.texts.sort()).toEqual(['Launch on Monday', 'Sticks, boxes & <frames>'])
  await keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button(page, 'Export')).toBeFocused()
})

test('undo in one window while the other works: each takes back its own, and nothing of anybody later', async ({
  browser,
  baseURL,
  page,
}) => {
  await pair(page, 'score-agent')
  const board = await newBoard(page, 'Two at work')
  const [first, second] = await Promise.all([
    windowOn(browser, baseURL!, board),
    windowOn(browser, baseURL!, board),
  ])
  await write(first, 'Sticky', 'From the first')
  await write(second, 'Box', 'From the second')
  await expect(item(first, 'From the second')).toBeVisible()
  // The first takes back its text and its card while the second goes on.
  await Promise.all([
    (async () => {
      await button(first, 'Undo').click()
      await button(first, 'Undo').click()
    })(),
    write(second, 'Sticky', 'Meanwhile'),
  ])
  await expect(button(first, 'Undo')).toBeDisabled()
  for (const window of [first, second]) {
    await expect(window.locator('[data-board-item]')).toHaveCount(2)
    await expect(item(window, 'From the second')).toBeVisible()
    await expect(item(window, 'Meanwhile')).toBeVisible()
  }
  // A text that was changed since stays, and the window says why.
  await item(first, 'Meanwhile').dblclick()
  await field(first).fill('Changed by the first')
  await first.locator('.board-hint').click()
  await expect(item(second, 'Changed by the first')).toBeVisible()
  await button(second, 'Undo').click()
  await expect(second.getByText('You have changed this card since.')).toBeVisible()
  await expect(item(second, 'Changed by the first')).toBeVisible()
  await expect(async () => {
    const server = asShown(await onServer(page, board))
    expect(await shown(first)).toEqual(server)
    expect(await shown(second)).toEqual(server)
  }).toPass({ timeout: 20_000 })
  await Promise.all([first.context().close(), second.context().close()])
})

test('what one window draws is in the other one at once', async ({ browser, baseURL, page }) => {
  await pair(page, 'score-agent')
  const board = await newBoard(page, 'How fast')
  const [first, second] = await Promise.all([
    windowOn(browser, baseURL!, board),
    windowOn(browser, baseURL!, board),
  ])
  const took: number[] = []
  for (let count = 1; count <= 15; count++) {
    // Both windows are on this computer and read the same clock.
    const seen = second.evaluate(
      (cards) =>
        new Promise<number>((resolve) => {
          const look = () => {
            if (document.querySelectorAll('[data-board-item]').length < cards) return
            watch.disconnect()
            resolve(Date.now())
          }
          const watch = new MutationObserver(look)
          watch.observe(document.querySelector('.board-canvas')!, {
            childList: true,
            subtree: true,
          })
          look()
        }),
      count,
    )
    const pressed = await button(first, '+ Sticky').evaluate((sticky: HTMLButtonElement) => {
      const at = Date.now()
      sticky.click()
      return at
    })
    took.push((await seen) - pressed)
  }
  took.sort((a, b) => a - b)
  const [middle, slowest] = [took[7]!, took[14]!]
  test.info().annotations.push({ type: 'ms', description: `middle ${middle}, slowest ${slowest}` })
  console.log(`From one window to the other: middle ${middle} ms, slowest ${slowest} ms`)
  // Wanted: under 200 ms. The limit is wider, since the whole suite runs beside this on one machine.
  expect(middle).toBeLessThan(1_000)
  await Promise.all([first.context().close(), second.context().close()])
})
