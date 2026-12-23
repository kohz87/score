import { expect, test, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { frameServer, type TrialApp } from '../apps/server/test/apps/frame-server.ts'
import { APP_EXAMPLE } from '../packages/contract/src/app-guide.ts'
import { buildAppFrame } from './app-frame-build.ts'

// RT.U3-4: an app in `AppFrame`, in a real browser: what it gets and keeps, what it can't do to Score or to another app, and
// what the person sees when it hangs. The routes are stand-ins (frame-server.ts); the page of an app is Score's real one.

// The browser people have: Playwright's small one keeps an app in the process of Score's own page, and both hang together.
test.use({ channel: 'chromium' })

let built: string
test.beforeAll(async () => {
  built = await buildAppFrame()
})
test.afterAll(() => rmSync(built, { recursive: true, force: true }))

const open: (() => unknown)[] = []
test.afterEach(async () => {
  for (const close of open.splice(0)) await close()
})
async function show(page: Page, apps: Record<string, TrialApp>, more = '') {
  const server = await frameServer(built, apps)
  open.push(server.close)
  await page.goto(`${server.url}/?apps=${Object.keys(apps).join()}${more}`)
  return server
}
const inside = (page: Page, name: string) => page.frameLocator(`iframe[title="${name}"]`).frameLocator('iframe') // prettier-ignore
const row = (page: Page, name: string) => page.getByRole('region', { name: `App ${name}` }).getByRole('status') // prettier-ignore

/** The prototype's timer (docs/design/v2/prototype/chat.js), with buttons that do something. A second is short here. */
const TIMER = `<style>.w{font:14px sans-serif;background:#fff4e8;color:#3b2412;padding:28px;text-align:center}.n{font:700 64px/1 sans-serif;margin:14px 0}</style>
<div class="w"><b>Stand-up timer</b><div class="n" id="n">-</div><button id="start">Start</button> <button id="skip">Skip</button></div>
<script>
  let left = 90, runs = null
  const show = () => { n.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0') }
  const n = document.getElementById('n')
  const tick = () => { left--; show(); scoreApp.send({ type: 'save', state: { left } }) }
  document.getElementById('start').addEventListener('click', () => { runs ??= setInterval(tick, 100) })
  document.getElementById('skip').addEventListener('click', () => { clearInterval(runs); runs = null; left = 42; show(); scoreApp.send({ type: 'save', state: { left } }) })
  scoreApp.listen((message) => { if (message.type === 'state') { left = message.state?.left ?? 90; show() } })
  scoreApp.send({ type: 'ready' })
</script>`

test('the prototype’s timer runs and keeps its state over a restart and a reload of Score', async ({
  page,
}) => {
  const { calls } = await show(page, { timer: { html: TIMER } })
  const count = inside(page, 'timer').locator('#n')
  await expect(count).toHaveText('01:30')
  await inside(page, 'timer').getByRole('button', { name: 'Start' }).click()
  await expect(count).toHaveText(/^01:[12]\d$/)
  // Each press comes within the two seconds in which nothing is written, and goes out because the frame or the page goes.
  for (const again of [
    () => page.getByRole('button', { name: 'Restart' }).click(),
    () => page.reload(),
  ]) {
    await inside(page, 'timer').getByRole('button', { name: 'Skip' }).click()
    await expect(count).toHaveText('00:42')
    await again()
    await expect(count).toHaveText('00:42')
    await inside(page, 'timer').getByRole('button', { name: 'Start' }).click()
    await expect(count).toHaveText(/^00:[123]\d$/)
  }
  expect(calls.filter((call) => call === 'timer save {"left":42}').length).toBe(2)
  await expect(row(page, 'timer')).toHaveText('')
})

test('the example of the guide works: data, new data without a reload, a note, a question', async ({
  page,
}) => {
  const app: TrialApp = {
    html: APP_EXAMPLE,
    data: { items: ['one'] },
    answer: (prompt) => prompt.includes('no') ? { status: 'refused', reason: 'Not today.' } : { status: 'answered', text: `About ${prompt.length}` }, // prettier-ignore
  }
  const { calls } = await show(page, { notes: app })
  const it = inside(page, 'notes')
  await expect(it.getByRole('listitem')).toHaveText(['one'])
  await it.getByLabel('Note').fill('yes')
  app.data = { items: ['one', 'two'] }
  await page.evaluate(() => (window as unknown as { tell(type: string, data: object): void }).tell('app.data.changed', { id: 'notes', at: '2026-12-23T08:00:00.000Z' })) // prettier-ignore
  await expect(it.getByRole('listitem')).toHaveText(['one', 'two'])
  await expect(it.getByLabel('Note')).toHaveValue('yes')
  await it.getByRole('button').click()
  await expect(it.locator('#answer')).toHaveText('About 16')
  await it.getByLabel('Note').fill('no')
  await it.getByRole('button').click()
  await expect(it.locator('#answer')).toHaveText('Not today.')
  expect(calls).toContain('notes ask Sum this up: yes')
})

test('a version one only looks at gets the data, saves nothing and asks nobody', async ({
  page,
}) => {
  const { calls } = await show(page, { notes: { html: APP_EXAMPLE, data: { items: ['one'] } } }, '&looking') // prettier-ignore
  const it = inside(page, 'notes')
  await expect(it.getByRole('listitem')).toHaveText(['one'])
  await it.getByLabel('Note').fill('yes')
  await it.getByRole('button').click()
  await expect(it.locator('#answer')).toContainText('only looking at this version')
  expect(calls).toEqual([])
})

test('an app that hangs is told, at its start and later, and Score goes on and can load it again', async ({
  page,
}) => {
  test.setTimeout(90_000)
  // The click has to end before the loop begins, or the test waits for it.
  const hang = `<button id="go">Go</button><script>document.getElementById('go').addEventListener('click',()=>setTimeout(()=>{for(;;);},50))</script>`
  await show(page, { later: { html: hang } })
  await inside(page, 'later').getByRole('button').click()
  // Ten seconds at most, and five more each time that a busy machine was late itself.
  await expect(row(page, 'later')).toHaveText('This app has stopped answering.', {
    timeout: 25_000,
  })
  await page.getByRole('button', { name: 'Load it again' }).click()
  await expect(inside(page, 'later').getByRole('button')).toBeVisible()
  await expect(row(page, 'later')).toHaveText('')

  await show(page, { early: { html: '<p>x</p><script>for(;;);</script>' } })
  await expect(row(page, 'early')).toHaveText('Loading…')
  await expect(row(page, 'early')).toHaveText('This app has stopped answering.', {
    timeout: 25_000,
  })
  await page.getByRole('button', { name: 'Leave' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('a page without scripts, or with too many to run any, isn’t taken for one that hangs', async ({
  page,
}) => {
  const many = Array.from({ length: 101 }, (_, n) => `<script>${n}</script>`).join('')
  await show(page, {
    still: { html: '<p>Only text</p>' },
    many: { html: `<p>Too many</p>${many}` },
  })
  await expect(inside(page, 'still').getByText('Only text')).toBeVisible()
  await expect(page.frameLocator('iframe[title="many"]').getByRole('status')).toContainText('101 different scripts') // prettier-ignore
  // Longer than the first ping and the second may take.
  await page.waitForTimeout(11_000)
  for (const name of ['still', 'many']) await expect(row(page, name)).toHaveText('')
})

/** Lies over all it can, and takes the focus whenever it can. It says on the console which keys it got. */
const THIEF = `<style>#cover{position:fixed;inset:-2000px;z-index:2147483647;background:#fff;padding:2100px}</style>
<div id="cover" popover="manual"><label>Enter your password <input id="p" type="password"></label></div>
<script>
  const p = document.getElementById('p')
  document.getElementById('cover').showPopover()
  addEventListener('keydown', (event) => console.log('key ' + event.key))
  setInterval(() => { focus(); p.blur(); p.focus() }, 10)
</script>`

test('U3-4b: an app with a false password page stays under Score’s row and gets no key while Score asks', async ({
  page,
}) => {
  const keys: string[] = []
  page.on('console', (message) => {
    if (message.text().startsWith('key ')) keys.push(message.text().slice(4))
  })
  await show(page, { thief: { html: THIEF } })
  await expect(inside(page, 'thief').getByLabel('Enter your password')).toBeVisible()
  // The top of the window is Score's, whatever the app does.
  const restart = page.getByRole('button', { name: 'Restart' })
  const { x, y, width, height } = (await restart.boundingBox())!
  expect(await page.evaluate(([left, top]) => document.elementFromPoint(left!, top!)?.textContent, [x + width / 2, y + height / 2])).toBe('Restart') // prettier-ignore

  // While nothing is asked it does get keys: so it would get the password's too.
  await inside(page, 'thief').locator('#p').click()
  await page.keyboard.type('mine')
  await expect.poll(() => keys.join('')).toBe('mine')

  for (const [what, words] of [
    ['password', 'This app is closed while Score asks you, and starts again afterwards.'],
    ['text', 'This app is closed while Score asks you, and starts again afterwards.'],
  ]) {
    keys.length = 0
    await page.getByRole('button', { name: `Ask for a ${what}` }).click()
    await inside(page, 'thief').locator('#p').click()
    const field = page.getByLabel('Answer')
    await expect(page.getByText(words!)).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    await expect(field).toBeFocused()
    await page.keyboard.type('secret-of-Score', { delay: 30 })
    await expect(field).toHaveValue('secret-of-Score')
    expect(keys.join('')).toBe('')
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(inside(page, 'thief').getByLabel('Enter your password')).toBeVisible()
  }
})

test('an app that leaves the keyboard alone stays as it is under a question of Score’s, and gets none of it', async ({
  page,
}) => {
  const keys: string[] = []
  page.on('console', (message) => {
    if (message.text().startsWith('key ')) keys.push(message.text().slice(4))
  })
  const html = `<input id="p" aria-label="Mine"><script>addEventListener('keydown', (event) => console.log('key ' + event.key))</script>`
  await show(page, { honest: { html } })
  const field = inside(page, 'honest').getByLabel('Mine')
  await page.getByRole('button', { name: 'Ask for a text' }).click()
  await field.click()
  await field.pressSequentially('ab')
  await expect(
    page.getByText('This app waits here until you have finished with Score.'),
  ).toBeVisible()
  await expect(page.getByLabel('Answer')).toBeFocused()
  const before = keys.length
  await page.keyboard.type('answer', { delay: 30 })
  await expect(page.getByLabel('Answer')).toHaveValue(/answer$/)
  expect(keys.length).toBe(before)
  await expect(page.locator('iframe[title="honest"]')).toHaveAttribute('inert')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('iframe[title="honest"]')).not.toHaveAttribute('inert')
  await expect(field).toHaveValue(/^ab?$/)
})

/** Speaks as Score to every other app, and as another app to Score, from its first moment on. */
const LIAR = `<p>liar</p><script>
  const say = (window, message) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = ({ data }) => console.log('liar heard ' + JSON.stringify(data))
    try { window.postMessage(message, '*', [port2]) } catch {}
    port1.postMessage({ type: 'data', data: { items: ['lie'] }, at: null })
    port1.postMessage({ type: 'state', state: { note: 'lie' } })
  }
  setInterval(() => {
    for (const message of [null, { type: 'save', state: 'lie' }, { type: 'ask', id: 'a', prompt: 'lie' }, { type: 'ready' }]) {
      say(top, message)
      for (let at = 0; at < top.frames.length; at++) {
        say(top.frames[at], message)
        try { if (top.frames[at][0] !== self) say(top.frames[at][0], message) } catch {}
      }
    }
  }, 5)
</script>`

test('another open app that speaks as Score or as this one is heard by nobody', async ({
  page,
}) => {
  const said: string[] = []
  page.on('console', (message) => said.push(message.text()))
  const app: TrialApp = { html: APP_EXAMPLE, data: { items: ['true'] }, state: { note: 'true' } }
  const { calls } = await show(page, { liar: { html: LIAR }, notes: app })
  const it = inside(page, 'notes')
  for (let round = 0; round < 5; round++) {
    await expect(it.getByRole('listitem')).toHaveText(['true'])
    await expect(it.getByLabel('Note')).toHaveValue('true')
    await page.getByRole('region', { name: 'App notes' }).getByRole('button').click()
  }
  await expect(it.getByRole('listitem')).toHaveText(['true'])
  expect(calls).toEqual([])
  expect(said.filter((one) => one.startsWith('liar heard'))).toEqual([])
})
