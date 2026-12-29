import { expect, test, type Page } from '@playwright/test'
import { AgentChatModelsSchema } from '../packages/contract/src/index.ts'
import { askFor, newBoard, onServer, web, windowOn } from './boards-windows.ts'
import { makeWorker } from './score-worker.ts'

// RT.U3-15: the chat bar of a board on the real server of fake mode: the model of this board alone, the talk seen there, Stop, a
// question that leads to the bell, by mouse, by keys and by finger.

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const field = (page: Page) => page.getByRole('textbox', { name: 'What to draw' })
const canvas = (page: Page) => page.getByRole('application', { name: 'Board' })

const shot = async (page: Page, name: string) => {
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${name}.png` })
}

async function open(page: Page, browser: Parameters<typeof windowOn>[0], baseURL: string) {
  const agent = await makeWorker(page)
  const allowed = await page.request.put(`/api/agents/${agent}/mcp`, {
    headers: web,
    data: { enabled: true, writesEnabled: true },
  })
  expect(allowed.ok(), await allowed.text()).toBe(true)
  const title = `Plan ${agent.slice(-6)}`
  const board = await newBoard(page, title)
  const window = await windowOn(browser, baseURL, board)
  const name = `Worker ${agent.slice(-4)}`
  await askFor(window, name)
  return { agent, board, title, name, window }
}
const models = async (page: Page, agent: string) =>
  AgentChatModelsSchema.parse(
    await (await page.request.get(`/api/agents/${agent}/chat-models`)).json(),
  ).chats

test('the model chosen on a board holds for its chat alone, and the talk is seen over the bar', async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(90_000)
  const { agent, board, title, name, window } = await open(page, browser, baseURL!)
  await button(window, `${name} on this board: Its own model. Change`).click()
  const list = window.getByRole('menu', { name: `Model for ${name}` })
  await expect(list.getByRole('menuitemradio').first()).toContainText('As the agent has it')
  const other = list.getByRole('menuitemradio').filter({ hasNotText: 'As the agent has it' })
  const label = (await other.first().locator('span').textContent())!
  await other.first().click()
  await expect(button(window, new RegExp(`on this board: ${label}`))).toBeVisible()
  const set = await models(page, agent)
  expect(set).toHaveLength(1)

  await field(window).fill('Draw the plan [fake:draw]')
  await field(window).press('Enter')
  await expect(field(window)).toHaveValue('')
  await expect(window.locator('[data-board-item]').filter({ hasText: 'Plan 2.5' })).toBeVisible({
    timeout: 30_000,
  })
  expect((await onServer(page, board)).items).toHaveLength(3)
  const link = window.getByRole('link', { name: 'Open the chat' })
  await expect(button(window, 'Close the answer')).toBeVisible({ timeout: 30_000 })
  await shot(window, 'talk-answer')
  await link.click()
  await expect(window).toHaveURL(/\/b\?room=board-/)
  await expect(window.getByText(`Board: ${title}`).first()).toBeVisible()
  expect(await models(page, agent)).toEqual(set)
})

test('by keys: an ask, Stop, folding, and Escape back to the canvas; no key of the bar is one of the board', async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(90_000)
  const { board, name, window } = await open(page, browser, baseURL!)
  await canvas(window).focus()
  await window.keyboard.press('Escape')
  await window.keyboard.press('Tab')
  await expect(field(window)).toBeFocused()
  await window.keyboard.type('sbf c? ')
  await window.keyboard.press('Shift+Enter')
  await window.keyboard.type('[fake:slow]')
  await expect(field(window)).toHaveValue('sbf c? \n[fake:slow]')
  await window.keyboard.press('Enter')
  await expect(window.getByText(`${name} is drawing…`)).toBeVisible({ timeout: 20_000 })
  await shot(window, 'talk-working')
  await field(window).fill('Next')
  await window.getByRole('button', { name: 'Stop', exact: true }).focus()
  await window.keyboard.press('Enter')
  await expect(window.getByText(`${name} is drawing…`)).toHaveCount(0, { timeout: 8_000 })
  await expect(field(window)).toHaveValue('Next')
  await field(window).press('Escape')
  await expect(canvas(window)).toBeFocused()
  expect((await onServer(page, board)).items).toEqual([])
  await button(window, 'Fold the bar').focus()
  await window.keyboard.press('Enter')
  await expect(canvas(window)).toBeFocused()
  await window.reload()
  await button(window, 'Next').press('Enter')
  await expect(field(window)).toBeFocused()
  await expect(field(window)).toHaveValue('Next')
})

test('a request of the agent leads to the bell over the board, and is answered there', async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(90_000)
  const { name, window } = await open(page, browser, baseURL!)
  // The bell holds what every agent asks: another one asks later, so its card is above this one's (NEW LW-s-24).
  const other = await open(page, browser, baseURL!)
  const asks = async (at: Awaited<ReturnType<typeof open>>) => {
    await field(at.window).fill('Tidy up [fake:dangerous]')
    await button(at.window, `Ask ${at.name}`).click()
    const said = at.window.locator('.board-talk-asks')
    await expect(said).toContainText(`${at.name} needs you.`, { timeout: 20_000 })
    return said
  }
  const line = await asks({ ...other, name, window })
  const otherLine = await asks(other)
  await shot(window, 'talk-asks')
  const address = window.url()
  await line.getByRole('link', { name: 'Answer' }).click()
  const refuse = (who: string) =>
    window
      .locator('.bold-needs-panel .bold-needs-section')
      .filter({ hasText: who })
      .getByRole('button', { name: /Deny|Refuse|Don’t/ })
  await expect(refuse(other.name)).toBeVisible()
  await expect(refuse(name)).toBeVisible()
  expect(window.url()).toBe(address)
  await refuse(name).click()
  await expect(line).toHaveCount(0, { timeout: 20_000 })
  await expect(otherLine).toBeVisible()
  await refuse(other.name).click()
  await expect(otherLine).toHaveCount(0, { timeout: 20_000 })
})
