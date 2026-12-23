import type { AppMessageOut } from '@score/contract'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { StreamContext } from '../../data/query-client.ts'
import type { StreamControl, StreamSource } from '../../data/stream.ts'
import { AppFrame } from './AppFrame.tsx'

// The states of the frame and what is asked of the server. What a real browser does is in e2e/v2-app-frame.spec.ts.

let calls: { path: string; body: unknown }[]
let tell: Parameters<StreamSource['subscribe']>[0]
let control: (what: StreamControl) => void
beforeEach(() => {
  calls = []
  vi.stubGlobal('focus', () => {})
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push({
      path: `${init.method} ${path}`,
      body: init.body && JSON.parse(init.body as string),
    })
    if (init.method === 'PUT') return new Response(null, { status: 204 })
    return Response.json({ data: { n: calls.length }, at: null, state: null })
  })
})
afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const settle = () => act(async () => { for (let at = 0; at < 6; at++) await new Promise((done) => setImmediate(done)) }) // prettier-ignore

/** Plays the app: it gets the port as own-script.ts does. */
async function load(heard: AppMessageOut[] = []) {
  const frame = screen.getByTitle<HTMLIFrameElement>('timer')
  let port!: MessagePort
  const inside = { postMessage: (_: unknown, __: string, [given]: [MessagePort]) => (port = given) }
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: { 0: inside } })
  fireEvent.load(frame)
  port.onmessage = ({ data }: MessageEvent<AppMessageOut>) =>
    data.type === 'ping' ? port.postMessage({ type: 'pong', n: data.n }) : void heard.push(data)
  await settle()
  return port
}
function show(props: Partial<Parameters<typeof AppFrame>[0]> = {}) {
  const client = {
    subscribe: (listener: typeof tell) => ((tell = listener), () => {}),
    onControl: (listener: typeof control) => ((control = listener), () => {}),
  }
  return render(
    <StreamContext value={{ client, queries: null } as never}>
      <AppFrame id="app 1" name="timer" version={3} runs {...props} />
    </StreamContext>,
  )
}
const status = () => screen.getByRole('status').textContent
const changed = (id: string) =>
  act(() => tell({ type: 'app.data.changed', data: { id, at: '2026-12-23T08:00:00.000Z' } } as never)) // prettier-ignore

test('the frame has no right but to run scripts, and only the opened app is ever asked for', async () => {
  show()
  const frame = screen.getByTitle('timer')
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('allow')).toBe('')
  expect(frame.getAttribute('src')).toBe('/api/apps/app%201/versions/3/page')
  expect(status()).toBe('Loading…')
  const heard: AppMessageOut[] = []
  const port = await load(heard)
  expect(status()).toBe('')
  for (const message of [
    { type: 'ready' },
    { type: 'save', state: 1 },
    { type: 'ask', id: 'a', prompt: 'x' },
    { type: 'save', state: 2, id: 'app 2' },
  ])
    // prettier-ignore
    port.postMessage(message)
  await settle()
  expect(calls.map(({ path }) => path).sort()).toEqual(['GET /api/apps/app%201/data', 'POST /api/apps/app%201/ask', 'PUT /api/apps/app%201/state']) // prettier-ignore
  await changed('app 2')
  await settle()
  expect(calls).toHaveLength(3)
  await changed('app 1')
  await settle()
  expect(heard.at(-1)).toMatchObject({ type: 'data' })
  act(() => control({ first: true } as StreamControl))
  await settle()
  expect(calls).toHaveLength(4)
  act(() => control({ first: false } as StreamControl))
  await settle()
  expect(calls).toHaveLength(5)
})

test('an app that says too much Score doesn’t know is taken away, and Restart begins anew', async () => {
  show()
  const port = await load()
  for (let at = 0; at < 200; at++) port.postMessage('?')
  await settle()
  expect(status()).toBe('This app sends things Score doesn’t know. It was stopped.')
  expect(screen.queryByTitle('timer')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
  expect(status()).toBe('Loading…')
  await load()
  expect(status()).toBe('')
})

test('a page that never loads, and an answer that holds no app, are told', async () => {
  vi.useFakeTimers()
  const { unmount } = show()
  act(() => void vi.advanceTimersByTime(15_000))
  expect(status()).toBe('This app has stopped answering.')
  expect(screen.getByRole('button', { name: 'Load it again' })).toBeDefined()
  unmount()
  show()
  fireEvent.load(screen.getByTitle('timer'))
  expect(status()).toBe('This app couldn’t be loaded.')
})

const DIALOGS = [
  '<dialog open></dialog>',
  '<div role="dialog"><button>Delete</button></div>',
  '<section><p role="alertdialog">Really?</p></section>',
  '<div aria-modal="true"></div>',
]
const add = async (html: string) => {
  const holder = document.createElement('div')
  holder.innerHTML = html
  document.body.append(holder)
  await settle()
  return holder
}

test('U3-4b: whatever Score asks, however it is built up, the app lies covered under it or is gone', async () => {
  const piece = fc.record({
    dialog: fc.constantFrom(...DIALOGS),
    password: fc.boolean(),
    hidden: fc.boolean(),
    leaves: fc.boolean(),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(piece, { minLength: 1, maxLength: 4 }), async (pieces) => {
      const { unmount } = show()
      await load()
      const holders = []
      let shown = false
      let password = false
      let taken = false
      for (const { dialog, password: asks, hidden, leaves } of pieces) {
        const field = asks ? '<input type="password">' : ''
        holders.push(await add(`<div ${hidden ? 'hidden' : ''}>${dialog}${field}</div>`))
        shown ||= !hidden
        password ||= asks && !hidden
        if (leaves) {
          act(() => void window.dispatchEvent(new Event('blur')))
          taken ||= shown
        }
        const frame = screen.queryByTitle('timer')
        expect(frame === null).toBe(password || taken)
        if (frame) expect(frame.hasAttribute('inert')).toBe(shown)
        expect(document.querySelector('.app-run-cover') !== null).toBe(shown)
      }
      holders.forEach((holder) => holder.remove())
      await settle()
      expect(screen.getByTitle('timer').hasAttribute('inert')).toBe(false)
      expect(document.querySelector('.app-run-cover')).toBeNull()
      unmount()
    }),
    { numRuns: 25 },
  )
})

test('what an app kept last is saved before it goes, and a stopped app doesn’t come back by itself', async () => {
  show()
  const port = await load()
  port.postMessage({ type: 'save', state: 1 })
  port.postMessage({ type: 'save', state: 2 })
  await settle()
  expect(calls.map(({ body }) => body)).toEqual([{ state: 1 }])
  const holder = await add('<div role="dialog"><input type="password"></div>')
  expect(calls.map(({ body }) => body)).toEqual([{ state: 1 }, { state: 2 }])
  holder.remove()
  await settle()
  expect(status()).toBe('Loading…')
  const again = await load()
  for (let at = 0; at < 200; at++) again.postMessage('?')
  await settle()
  const other = await add('<input type="password">')
  other.remove()
  await settle()
  expect(status()).toContain('It was stopped.')
  expect(screen.queryByTitle('timer')).toBeNull()
})

test('without scripts it is a page nobody listens to, and only looking saves and asks nothing', async () => {
  const { unmount } = show({ runs: false })
  const frame = screen.getByTitle<HTMLIFrameElement>('timer')
  const given = vi.fn()
  Object.defineProperty(frame, 'contentWindow', { value: { 0: { postMessage: given } } })
  fireEvent.load(frame)
  expect([status(), given.mock.calls]).toEqual(['', []])
  unmount()
  show({ looking: true })
  const heard: AppMessageOut[] = []
  const port = await load(heard)
  port.postMessage({ type: 'save', state: 1 })
  port.postMessage({ type: 'ask', id: 'a', prompt: 'x' })
  await settle()
  expect(calls).toEqual([])
  expect(heard).toEqual([{ type: 'refused', id: 'a', reason: 'You are only looking at this version. It can ask a model once you use it.' }]) // prettier-ignore
})
