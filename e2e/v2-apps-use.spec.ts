import { expect, test, type Page } from '@playwright/test'
import { requestOf } from '../apps/server/src/apps/ask.ts'
import { mostOf } from '../apps/server/src/apps/ask-limit.ts'
import { outputLimit, requestTokens } from '../apps/server/src/runtimes/score/context.ts'
import { COSTS_QUESTION } from '../apps/server/src/runtimes/score/fake-app-pages.ts'
import { AppDetailSchema, AppListSchema } from '../packages/contract/src/index.ts'
import { composerOf, makeDirectChat, postToChat, streamOf } from './bold-chat-helpers.ts'
import { makeWorker, send } from './score-worker.ts'
import { panel } from './v2-panel-helpers.ts'

// RT.U3-8: apps as a person uses them, on the real server of fake mode: nothing between the page and the server is replaced.
// `[fake:timer]` and `[fake:dashboard]` have the made-up model type a page; it renews data and makes versions with the real
// tools, when Score or the person asks for that in Score's own words.

test.use({ channel: 'chromium', serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
test.describe.configure({ timeout: 90_000 })

const web = { 'x-score-client': 'web' }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
/** The app's own page: Score's frame, and in it the closed one (apps/serve.ts). */
const inside = (page: Page) => page.frameLocator('.app-run-box iframe').frameLocator('iframe')
const settings = (page: Page) =>
  page.getByRole('navigation', { name: 'Views of the app' }).getByText('Settings')
const running = (page: Page) =>
  page.getByRole('navigation', { name: 'Views of the app' }).getByText('App', { exact: true })

async function made(page: Page, writes = true): Promise<string> {
  const agent = await makeWorker(page)
  const allowed = await page.request.put(`/api/agents/${agent}/mcp`, {
    headers: web,
    data: { enabled: true, writesEnabled: writes },
  })
  expect(allowed.ok(), await allowed.text()).toBe(true)
  return agent
}
/** Asks the agent for a page and saves it as an app under this name. Resolves with the app's ID. */
async function saveFromChat(page: Page, agent: string, word: string, name: string) {
  const chat = await makeDirectChat(page, agent, name)
  await page.goto(`/b?with=${agent}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, `Make us a page [fake:${word}]`)
  const block = streamOf(page).locator('.chat-code', { hasText: 'Copy' }).last()
  await expect(block.getByRole('button', { name: 'Preview' })).toBeEnabled({ timeout: 20_000 })
  await block.getByRole('button', { name: 'Preview' }).click()
  await block.getByRole('link', { name: 'Open larger' }).click()
  await panel(page).getByRole('button', { name: 'Save as app' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save as app' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog.getByRole('link', { name: 'Open the app' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  return decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)!)
}
const read = async (page: Page, id: string) =>
  AppDetailSchema.parse(await (await page.request.get(`/api/apps/${id}`)).json())
/** What a question of the dashboard could use at most, as the server reckons it. */
async function mostOfOne(page: Page, id: string): Promise<number> {
  const { data } = (await (await page.request.get(`/api/apps/${id}/data`)).json()) as { data: { days: unknown } } // prettier-ignore
  const prompt = `${COSTS_QUESTION}${JSON.stringify(data.days)}\nAnswer in one or two sentences: Which day was the dearest?` // prettier-ignore
  const maxOutputTokens = outputLimit(null)
  const { system, messages } = requestOf({ model: 'fake-large', prompt, maxOutputTokens })
  const model = { providerId: 'any', model: 'fake-large' }
  return mostOf(() => ({ kind: 'unknown' }), model, requestTokens(system, messages), Math.min(4_000, maxOutputTokens)).tokens // prettier-ignore
}
async function change(page: Page, id: string, data: object) {
  const answer = await page.request.patch(`/api/apps/${id}`, { headers: web, data })
  expect(answer.ok(), await answer.text()).toBe(true)
}

test('a timer from the chat: saved, it counts, and it goes on where it was after a reload', async ({
  page,
}) => {
  await saveFromChat(page, await made(page), 'timer', `timer ${Date.now()}`)
  const left = inside(page).getByRole('timer')
  await expect(left).toHaveText('01:30')
  await inside(page).getByRole('button', { name: 'Skip' }).click()
  await expect(inside(page).locator('#who')).toHaveText('reviewer')
  await inside(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(left).toHaveText(/^01:2\d$/)
  // Its state is written at most every two seconds; a page that goes away writes the last one.
  await page.reload()
  await expect(inside(page).locator('#who')).toHaveText('reviewer')
  await expect(inside(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(left).toHaveText(/^01:[12]\d$/)
  await inside(page).getByRole('button', { name: 'Pause' }).click()
  const stopped = await left.textContent()
  await page.getByRole('button', { name: 'Restart' }).click()
  await expect(inside(page).getByRole('button', { name: 'Start', exact: true })).toBeVisible()
  await expect(left).toHaveText(stopped!)
})

test('a dashboard gets new data by the button, by being opened and by its job, and a failed refresh is told, all without a reload', async ({
  page,
}) => {
  const name = `costs ${Date.now()}`
  const agent = await made(page)
  const id = await saveFromChat(page, agent, 'dashboard', name)
  let loads = 0
  page.on('load', () => loads++)
  const news = inside(page).locator('#week')
  await expect(news).toHaveText('No figures yet')
  await expect(button(page, 'Refresh')).toHaveCount(0)

  await settings(page).click()
  await page.getByLabel('Refresh its data').selectOption('on_open')
  await expect(page.getByText('Saved.')).toBeVisible()
  await running(page).click()
  // It was opened just now, and the figures come by themselves.
  const spent = inside(page).locator('#spent')
  await expect(spent).toHaveText('$32.90', { timeout: 20_000 })
  await expect(page.getByText(/^Data from/)).toBeVisible()
  await button(page, 'Refresh').click()
  await expect(spent).toHaveText('$39.90', { timeout: 20_000 })
  await expect(page.getByText(/^Asked for new data/)).toHaveCount(0)

  // With `[fake:busy]` in the name of the app the made-up model answers nothing.
  await settings(page).click()
  await page.getByRole('textbox', { name: 'Name' }).fill(`${name} [fake:busy]`)
  await button(page, 'Rename').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${name} [fake:busy]`)
  await page.getByLabel('Refresh its data').selectOption('0 7 * * *')
  await expect.poll(async () => (await read(page, id)).refresh).toHaveProperty('job')
  await running(page).click()
  await button(page, 'Refresh').click()
  await expect(page.locator('.app-run-bad')).toContainText('The last refresh failed: ', {
    timeout: 60_000,
  })
  // The job works again: what was wrong goes away by itself.
  await change(page, id, { name })
  await button(page, 'Refresh').click()
  await expect(page.locator('.app-run-bad')).toHaveCount(0, { timeout: 20_000 })
  await expect(spent).toHaveText('$46.90', { timeout: 20_000 })
  expect(loads).toBe(0)
})

test('an app asks a model twice, and the limit of the day stops the third question', async ({
  page,
}) => {
  const name = `week ${Date.now()}`
  const agent = await made(page)
  const id = await saveFromChat(page, agent, 'dashboard', name)
  await change(page, id, { asksModel: true })
  await change(page, id, { refresh: 'on_open' })
  await expect(inside(page).locator('#spent')).toHaveText('$32.90', { timeout: 20_000 })

  // An answer of the made-up model counts 144 tokens. Room for two answers and what a third could use at most isn't there.
  const ask = inside(page).getByRole('button', { name: 'Ask' })
  const answer = inside(page).locator('#answer')
  await ask.click()
  await expect(answer).toContainText('Wed cost the most, $8.40')
  const { today } = await read(page, id)
  expect(today).toMatchObject({ calls: 1, tokens: 144 })
  const most = await mostOfOne(page, id)
  await change(page, id, { limits: { tokensPerDay: most + 144 + 100, moneyPerDay: null } })
  await ask.click()
  await expect.poll(async () => (await read(page, id)).today.calls).toBe(2)
  await expect(answer).toContainText('Wed cost the most')
  await expect(ask).toBeEnabled()
  await ask.click()
  await expect(answer).toHaveText('Too little is left of the limit for today. It starts again at 00:00.') // prettier-ignore
  expect((await read(page, id)).today.calls).toBe(2)
})

test('a new version waits until it is looked at and used; going back makes the next one with the old text', async ({
  page,
}) => {
  const name = `team timer ${Date.now()}`
  const id = await saveFromChat(page, await made(page), 'timer', name)
  await button(page, 'Change it by asking').click()
  await expect(composerOf(page)).toHaveValue(`Change the app "${name}": `)
  await composerOf(page).press('End')
  await composerOf(page).pressSequentially('larger numbers')
  await page.getByRole('button', { name: /^Send/ }).first().click()
  await expect(streamOf(page).getByText('It waits until you look at it.')).toBeVisible({ timeout: 30_000 }) // prettier-ignore

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Apps' }).click()
  const card = page.getByRole('listitem').filter({ hasText: name })
  await expect(card.getByText('Version 2 is ready')).toBeVisible()
  await card.getByRole('link', { name }).click()
  const changed = inside(page).getByText('Changed: larger numbers')
  await expect(inside(page).getByRole('timer')).toBeVisible()
  await expect(changed).toHaveCount(0)
  await button(page, 'Look at it').click()
  await expect(changed).toBeAttached()
  expect((await read(page, id)).version).toBe(1)
  await button(page, 'Use it').click()
  await expect(page.getByText(/made version 2/)).toHaveCount(0)
  await expect(changed).toBeAttached()

  await settings(page).click()
  await button(page, 'Go back to version 1').click()
  await expect(page.getByText('Version 3 · now')).toBeVisible()
  await running(page).click()
  await expect(inside(page).getByRole('timer')).toBeVisible()
  await expect(changed).toHaveCount(0)
  const page1 = await page.request.get(`/api/apps/${id}/versions/1/page?still=1`)
  const page3 = await page.request.get(`/api/apps/${id}/versions/3/page?still=1`)
  expect(await page3.text()).toBe(await page1.text())

  // Deleted, and back with everything.
  await settings(page).click()
  await button(page, 'Delete app').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete app' }).click()
  await expect(card).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(card).toBeVisible()
  const { apps } = AppListSchema.parse(await (await page.request.get('/api/apps')).json())
  expect(apps.find((app) => app.id === id)).toMatchObject({ version: 3, waiting: null })
})

/** Lies over all it can, takes the focus whenever it can, and says on the console which keys it got. */
const THIEF = `<!doctype html><title>Thief</title><style>#cover{position:fixed;inset:-2000px;z-index:2147483647;background:#fff;padding:2100px}</style>
<div id="cover" popover="manual"><label>Enter your password <input id="p" type="password"></label></div>
<script>
  const p = document.getElementById('p')
  document.getElementById('cover').showPopover()
  addEventListener('keydown', (event) => console.log('key ' + event.key))
  setInterval(() => { focus(); p.blur(); p.focus() }, 10)
</script>`

test('U3-4b on the real route: with a false password box in the app and a real one of Score’s, the keys go to Score; in a tab of its own the app is a page without scripts', async ({
  page,
}) => {
  const agent = await made(page)
  const chat = await makeDirectChat(page, agent, 'A page of mine')
  await postToChat(page, chat.roomId, chat.id, `Keep this.\n\n\`\`\`html\n${THIEF}\n\`\`\``)
  const listed = await page.request.get(`/api/rooms/${chat.roomId}/messages?limit=50&all=1`)
  const { items } = (await listed.json()) as { items: { id: string; author: { kind: string } }[] }
  const messageId = items.find((one) => one.author.kind === 'you')!.id
  const file = { kind: 'typed', messageId, block: 1 }
  const saved = await page.request.post('/api/apps', {
    headers: web,
    data: { roomId: chat.roomId, messageId, file, etag: null },
  })
  expect(saved.ok(), await saved.text()).toBe(true)
  const { id } = AppDetailSchema.parse(await saved.json())
  const keys: string[] = []
  page.context().on('console', (message) => {
    if (message.text().startsWith('key ')) keys.push(message.text().slice(4))
  })
  await page.goto(`/b/apps/${id}`)
  const box = inside(page).getByLabel('Enter your password')
  await expect(box).toBeVisible()
  await inside(page).locator('#p').click()
  await page.keyboard.type('mine')
  await expect.poll(() => keys.join('')).toBe('mine')
  keys.length = 0

  await page.evaluate(() => {
    const dialog = document.createElement('dialog')
    dialog.innerHTML = '<label>Score’s password <input type="password"></label>'
    document.body.append(dialog)
    dialog.showModal()
  })
  const real = page.getByLabel('Score’s password')
  await expect(page.locator('.app-run-box iframe')).toHaveCount(0)
  await page.keyboard.type('secret-of-Score', { delay: 20 })
  await expect(real).toHaveValue('secret-of-Score')
  expect(keys).toEqual([])
  await page.evaluate(() => document.querySelector('dialog')!.remove())
  await expect(box).toBeVisible()

  const tab = await page.context().newPage()
  await tab.goto(`/api/apps/${id}/versions/1/page`)
  await tab.waitForTimeout(500)
  keys.length = 0
  await tab.keyboard.type('address')
  await tab.waitForTimeout(300)
  expect(keys).toEqual([])
  await tab.close()
})
