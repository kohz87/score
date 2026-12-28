import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { Browser } from '../../../src/desks/browser/types.ts'
import { FAKE_WEB } from '../../../src/desks/browser/fake-pages.ts'
import { EVENTS, METHODS } from '../../../src/desks/browser/protocol.ts'
import { click, desk, expects, go, named, onPage, SITE, type, URL_, web } from './helpers.ts'

const nodes = () => [
  { role: 'button', name: 'A' },
  { role: 'textbox', name: 'To', attributes: { type: 'text' } },
]

test('a stop at any moment of any action ends it with the reason, and the next action works', async () => {
  const actions: Record<
    string,
    (browser: Browser, signal: AbortSignal, refs: { a: never; to: never }) => Promise<unknown>
  > = {
    open: (browser, signal) => browser.open(URL_, signal),
    read: (browser, signal) => browser.read(signal),
    look: (browser, signal) => browser.look(signal),
    click: (browser, signal, { a }) => browser.act(click(a), expects(a), signal),
    type: (browser, signal, { to }) => browser.act(type(to, 'x', true), expects(to), signal),
    back: (browser, signal) => browser.back(signal),
    scroll: (browser, signal) => browser.scroll(100, signal),
  }
  await Promise.all(
    Object.entries(actions).map(async ([name, act]) => {
      let ended = false
      for (let moment = 0; !ended; moment++) {
        const { browser, fake } = desk(web(nodes()))
        await browser.open(URL_, go())
        if (name === 'back') await browser.open(`${URL_}#2`, go())
        const reading = await browser.read(go())
        const refs = { a: named(reading, 'A') as never, to: named(reading, 'To') as never }
        const stop = new AbortController()
        const reason = new Error('stopped')
        let messages = 0
        let after = 0
        fake.onMessage = (method, params) => {
          if (
            stop.signal.aborted &&
            method.startsWith('Input.') &&
            params['type'] !== 'mouseReleased' &&
            params['type'] !== 'keyUp'
          )
            after++
          if (messages++ === moment) stop.abort(reason)
        }
        const result = await act(browser, stop.signal, refs).then(
          () => 'done',
          (error: unknown) => error,
        )
        ended = !stop.signal.aborted
        if (!ended) expect([reason, 'done'], `${name} ${moment}`).toContain(result)
        expect(after, `${name} ${moment}`).toBe(0)
        fake.onMessage = () => {}
        expect(await browser.open(URL_, go())).toMatchObject({ site: SITE })
      }
    }),
  )
})

test('an action that is already stopped starts nothing', async () => {
  const { browser, fake } = desk(web([]))
  await expect(browser.open(URL_, AbortSignal.abort(new Error('stopped')))).rejects.toThrow(
    'stopped',
  )
  expect(fake.sent).toEqual([])
})

test('when the line breaks each call ends with a sentence, and the desk is told once', async () => {
  const { browser, fake, closed } = await onPage(nodes())
  fake.onMessage = (method) => {
    if (method === 'Accessibility.getFullAXTree') fake.end()
  }
  await expect(browser.read(go())).rejects.toThrow('The browser has closed.')
  for (const call of [
    browser.open(URL_, go()),
    browser.look(go()),
    browser.back(go()),
    browser.scroll(1, go()),
  ])
    await expect(call).rejects.toThrow('The browser has closed.')
  expect(browser.state()).toMatchObject({ site: null, loading: false })
  expect(closed()).toBe(1)
})

test('a page that crashes or closes itself: a sentence, and the next open works', async () => {
  for (const how of ['crashed', 'closed'] as const) {
    const { browser, fake } = await onPage(nodes())
    fake.onMessage = (method) => {
      if (method === 'Page.captureScreenshot') fake.lose(how)
    }
    await expect(browser.look(go())).rejects.toThrow(
      how === 'crashed' ? 'The page has crashed.' : 'The page was closed.',
    )
    expect(await browser.open(URL_, go())).toMatchObject({ site: SITE, title: 'Page' })
    expect((await browser.read(go())).elements).toHaveLength(2)
  }
})

test('a page that never ends loading is given as it is, in the time that is allowed', async () => {
  const { browser } = desk(web(nodes(), { endless: true }))
  const start = performance.now()
  expect(await browser.open(URL_, go())).toMatchObject({ site: SITE, loading: true })
  expect(performance.now() - start).toBeLessThan(5000)
  expect((await browser.read(go())).elements).toHaveLength(2)
})

test('a picture is a PNG', async () => {
  const { browser } = await onPage(nodes())
  const { png, state } = await browser.look(go())
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  expect(state.site).toBe(SITE)
})

test('two actions at once take turns', async () => {
  const { browser, fake, reading } = await onPage(nodes())
  const [a, to] = [named(reading, 'A'), named(reading, 'To')]
  await Promise.all([
    browser.act(type(to, 'x'), expects(to), go()),
    browser.act(click(a), expects(a), go()),
  ])
  expect(fake.did.map((one) => [one.do, one.node?.name])).toEqual([
    ['click', 'To'],
    ['key', 'To'],
    ['type', 'To'],
    ['click', 'A'],
  ])
})

test('the pages of fake mode can be opened and read', async () => {
  const { browser } = desk()
  for (const url of Object.keys(FAKE_WEB.pages)) {
    expect((await browser.open(url, go())).address).toBe(url)
    expect((await browser.read(go())).elements.length).toBeGreaterThan(0)
  }
})

test('R6-5d: no method that runs a script in a page is known, and nobody writes to the line beside the wire', () => {
  const names = [...Object.keys(METHODS), ...Object.keys(EVENTS)]
  expect(
    names.filter((name) => /^(Runtime|Debugger|Worker|ServiceWorker|WebMCP)\./.test(name)),
    // The last three only bring the errors of an app's page (decision 249).
  ).toEqual([
    'Runtime.runIfWaitingForDebugger',
    ...['Runtime.enable', 'Runtime.consoleAPICalled', 'Runtime.exceptionThrown'],
  ])
  expect(
    names.filter((name) =>
      /(?<!java)script|evaluate|callFunction|setDocumentContent|OuterHTML|setAttribute|fulfill|addBinding/i.test(
        name,
      ),
    ),
  ).toEqual([])
  const folder = join(import.meta.dirname, '../../../src/desks/browser')
  const sources = readdirSync(folder)
    .filter((file) => !file.startsWith('fake-'))
    .map((file) => readFileSync(join(folder, file), 'utf8'))
    .join('\n')
  expect(sources.match(/socket\.write\(/g)).toHaveLength(1)
  // One place navigates, and it refuses what isn't a web address.
  expect(sources.match(/'Page\.navigate'/g)).toHaveLength(2)
})
