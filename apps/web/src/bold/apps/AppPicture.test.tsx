import type { AppMessageOut } from '@score/contract'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { StreamSource } from '../../data/stream.ts'
import type { PictureMay } from './AppPicture.tsx'
import { everythingInView } from './apps-test-helpers.tsx'

// What a small picture that runs may do, and what ends that. What a real browser does is in e2e/v2-apps-pictures.spec.ts.

let calls: string[]
let tell: Parameters<StreamSource['subscribe']>[0]
beforeEach(() => {
  calls = []
  // Whoever misbehaved stands still until Score is loaded again.
  vi.resetModules()
  everythingInView()
  vi.stubGlobal('focus', () => {})
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push(`${init.method ?? 'GET'} ${path}`)
    return Response.json({ data: { n: 7 }, at: null, state: { left: 3 } })
  })
})
afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
const settle = () => act(async () => { for (let at = 0; at < 6; at++) await new Promise((done) => setImmediate(done)) }) // prettier-ignore

async function show(ids: string[], may: PictureMay = 'run') {
  const { StreamContext } = await import('../../data/query-client.ts')
  const { AppPicture } = await import('./AppPicture.tsx')
  const client = {
    subscribe: (listener: typeof tell) => ((tell = listener), () => {}),
    onControl: () => () => {},
  }
  const view = (may: PictureMay) => (
    <StreamContext value={{ client, queries: null } as never}>
      <input />
      {ids.map((id) => (
        <AppPicture key={id} id={id} version={1} may={may} />
      ))}
    </StreamContext>
  )
  const { rerender } = render(view(may))
  return (next: PictureMay) => rerender(view(next))
}
const frames = () => [...document.querySelectorAll('iframe')]
/** Each picture that is there: which app, and whether it runs. */
const seen = () =>
  frames().map((one) => {
    const [, id, still] = /^\/api\/apps\/(.+)\/versions\/1\/page(\?still=1)?$/.exec(one.getAttribute('src')!)! // prettier-ignore
    expect(one.getAttribute('sandbox')).toBe(still ? '' : 'allow-scripts')
    expect([one.inert || one.hasAttribute('inert'), one.tabIndex]).toEqual([true, -1])
    return `${id} ${still ? 'still' : 'runs'}`
  })

/** Plays the app: it gets the port as own-script.ts does. */
async function load(frame: HTMLIFrameElement, answers = true) {
  const heard: AppMessageOut[] = []
  let port!: MessagePort
  const inside = { postMessage: (_: unknown, __: string, [given]: [MessagePort]) => (port = given) }
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: { 0: inside } })
  fireEvent.load(frame)
  port.onmessage = ({ data }: MessageEvent<AppMessageOut>) =>
    data.type !== 'ping' ? void heard.push(data) : answers && port.postMessage({ type: 'pong', n: data.n }) // prettier-ignore
  await settle()
  return { port, heard }
}

test('U3-9f: a picture that runs gets its data and its state; it saves nothing, asks no model and starts no refresh', async () => {
  await show(['a'])
  const { port, heard } = await load(frames()[0]!)
  for (const message of [
    { type: 'ready' },
    { type: 'save', state: 1 },
    { type: 'ask', id: 'q', prompt: 'x' },
    { type: 'refresh' },
  ])
    // prettier-ignore
    port.postMessage(message)
  await settle()
  expect(calls).toEqual(['GET /api/apps/a/data'])
  expect(heard).toContainEqual({ type: 'data', data: { n: 7 }, at: null })
  expect(heard.find((one) => one.type === 'refused')).toMatchObject({ id: 'q' })
  act(() => tell({ type: 'app.data.changed', data: { id: 'b', at: 'x' } } as never))
  await settle()
  expect(calls).toHaveLength(1)
  act(() => tell({ type: 'app.data.changed', data: { id: 'a', at: 'x' } } as never))
  await settle()
  expect(calls).toEqual(['GET /api/apps/a/data', 'GET /api/apps/a/data'])
})

test('U3-9f: they start one after the other; the one that hangs is still from then on, and the rest run again', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
  await show(['a', 'b', 'c'])
  expect(seen()).toEqual(['a runs'])
  await load(frames()[0]!)
  expect(seen()).toEqual(['a runs', 'b runs'])
  const [first] = frames()
  // Its page never ends to load: nothing has been heard of it.
  for (let at = 0; at < 6; at++) {
    act(() => void vi.advanceTimersByTime(2_000))
    await settle()
  }
  // Every frame is another one: the process in which it loops is gone.
  expect(frames().includes(first!)).toBe(false)
  expect(seen().sort()).toEqual(['a runs', 'b still'])
})

test('U3-9f: when one hangs later, nobody knows which: all of them stand still', async () => {
  await show(['a', 'b'])
  await load(frames()[0]!, true)
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
  const { port } = await load(frames()[1]!, true)
  expect(seen()).toEqual(['a runs', 'b runs'])
  port.onmessage = null
  for (let at = 0; at < 8; at++) {
    act(() => void vi.advanceTimersByTime(2_000))
    await settle()
  }
  expect(seen()).toEqual(['a still', 'b still'])
})

test('U3-9f: one that floods Score, and one that takes the keyboard, stands still, and the keyboard is back', async () => {
  await show(['a', 'b'])
  const { port } = await load(frames()[0]!)
  for (let at = 0; at < 200; at++) port.postMessage('?')
  await settle()
  expect(seen()).toEqual(['a still', 'b runs'])
  await load(frames()[1]!)
  const field = document.querySelector('input')!
  field.focus()
  frames()[1]!.focus()
  expect(document.activeElement).toBe(frames()[1])
  act(() => void window.dispatchEvent(new Event('blur')))
  expect(seen()).toEqual(['a still', 'b still'])
  expect(document.activeElement).toBe(field)
})

test('U3-9f: one that fills the history of the tab ends them all', async () => {
  await show(['a', 'b'])
  const length = vi.spyOn(history, 'length', 'get').mockReturnValue(3)
  const loading = load(frames()[0]!)
  length.mockReturnValue(4)
  await loading
  expect(seen()).toEqual(['a still', 'b still'])
})

test('U3-4b: while Score asks for a password no picture is there', async () => {
  const now = await show(['a', 'b'])
  await load(frames()[0]!)
  now('nothing')
  expect(frames()).toEqual([])
  now('run')
  expect(seen()).toEqual(['a runs'])
})
