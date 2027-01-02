import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// The channel to the closed frame that draws diagrams (decision 284). Mermaid itself is run in
// apps/server/test/http/diagram-frame.test.ts and in e2e/score-drawn.spec.ts.

vi.mock('mermaid/dist/mermaid.min.js?url', () => ({ default: '/mermaid.js' }))
type Asked = { n: number; text: string; dark: boolean }
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
let asked: Asked[]
let answer: (asked: Asked) => object | null
let frames: number
let diagrams: typeof import('./diagrams.ts')

beforeEach(async () => {
  vi.resetModules()
  ;[asked, frames] = [[], 0]
  answer = ({ n }) => ({ n, svg: SVG, width: 10, height: 5 })
  vi.stubGlobal('fetch', async () => new Response('library'))
  vi.stubGlobal('MessageChannel', function () {
    const port1 = {
      onmessage: null as ((event: { data: object }) => void) | null,
      close: () => {},
      postMessage(one: Asked) {
        asked.push(one)
        const data = answer(one)
        if (data) queueMicrotask(() => port1.onmessage?.({ data }))
      },
    }
    return { port1, port2: {} }
  })
  const append = document.body.append.bind(document.body)
  vi.spyOn(document.body, 'append').mockImplementation((frame) => {
    append(frame)
    frames++
    expect((frame as HTMLIFrameElement).getAttribute('sandbox')).toBe('allow-scripts')
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage: () => {} } })
    queueMicrotask(() => (frame as HTMLElement).dispatchEvent(new Event('load')))
  })
  diagrams = await import('./diagrams.ts')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})
const draw = (text: string, signal = new AbortController().signal) =>
  (diagrams.diagramQuery(text, true).queryFn as (c: object) => Promise<unknown>)({ signal }).catch((error: { why?: string }) => error.why ?? 'dropped') // prettier-ignore

test('diagrams are drawn one after the other by one frame; one that nobody waits for is passed over', async () => {
  const gone = new AbortController()
  const all = [draw('a'), draw('b', gone.signal), draw('c')]
  gone.abort()
  expect(await Promise.all(all)).toEqual([
    { svg: SVG, width: 10, height: 5 },
    'dropped',
    { svg: SVG, width: 10, height: 5 },
  ])
  expect(asked.map(({ text, dark }) => [text, dark])).toEqual([['a', true], ['c', true]]) // prettier-ignore
  expect(frames).toBe(1)
})

test.each<[string, object]>([
  ['no drawing', { svg: '<html>', width: 1, height: 1 }],
  ['a size that is none', { svg: SVG, width: Number.NaN, height: 1 }],
  ['no size', { svg: SVG }],
  ['too long', { svg: `<svg>${'x'.repeat(2_000_001)}`, width: 1, height: 1 }],
])('what comes back is only taken when it is a drawing: %s', async (_, wrong) => {
  answer = ({ n }) => ({ n, ...wrong })
  expect(await draw('a')).toBe('broken')
  // The frame is made anew for the next one.
  answer = ({ n }) => ({ n, svg: SVG, width: 1, height: 1 })
  expect(await draw('b')).toMatchObject({ svg: SVG })
  expect(frames).toBe(2)
})

test.each([
  ['outside', '<svg xmlns="http://www.w3.org/2000/svg"><image href="http://192.0.2.1/a.png"/></svg>'],
  ['outside', '<svg xmlns="http://www.w3.org/2000/svg"><a href="https://example.com/"><path d="M0 0"/></a></svg>'],
  ['large', `<svg xmlns="http://www.w3.org/2000/svg">${'<g/>'.repeat(200_001)}</svg>`],
])('a picture that would be %s is refused, and the frame goes on', async (why, svg) => {
  answer = ({ n }) => ({ n, svg, width: 1, height: 1 })
  expect(await draw('a')).toBe(why)
  answer = ({ n }) => ({ n, svg: SVG, width: 1, height: 1 })
  expect(await draw('b')).toMatchObject({ svg: SVG })
  expect(frames).toBe(1)
}) // prettier-ignore

test('a mistake keeps the frame; no answer ends it', async () => {
  answer = ({ n }) => ({ n, why: 'mistake' })
  expect(await draw('a')).toBe('mistake')
  vi.useFakeTimers()
  answer = () => null
  const slow = draw('b')
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await slow).toBe('slow')
  expect([frames, document.querySelectorAll('iframe').length]).toEqual([1, 0])
})
