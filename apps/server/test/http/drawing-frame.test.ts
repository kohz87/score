import fastify from 'fastify'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import { expect, test } from 'vitest'
import { registerDrawingFrame } from '../../src/http/drawing-frame.ts'

// Decision 284: an SVG of an agent is painted in a closed page of its own. What that is good for is measured in a real browser
// (e2e/score-drawn-walls.spec.ts).

async function asked() {
  const app = fastify()
  registerDrawingFrame(app)
  const answer = await app.inject('/api/drawing-frame')
  await app.close()
  return answer
}

test('the frame reaches nothing, runs only its own script, and shows pictures that come as words', async () => {
  const { headers, body } = await asked()
  const hash = (tag: string) =>
    `'sha256-${createHash('sha256')
      .update(new RegExp(`<${tag}>([^]*)</${tag}>`).exec(body)![1]!)
      .digest('base64')}'`
  expect(String(headers['content-security-policy']).split('; ')).toEqual([
    ...['sandbox allow-scripts', "default-src 'none'", `script-src ${hash('script')}`],
    ...[`style-src ${hash('style')}`, 'img-src data:', "connect-src 'none'", "form-action 'none'"],
    ...["base-uri 'none'", "frame-ancestors 'self'"],
  ])
  expect(headers['connection-allowlist']).toBe('()')
})

test('it draws the one text that Score gives it, and answers only once that is painted', async () => {
  const script = /<script>([^]*)<\/script>/.exec((await asked()).body)![1]!
  const hears = new Set<(event: object) => void>()
  const pictures: { src: string; onload(): void; onerror(): void }[] = []
  const done: string[] = []
  const parent = {}
  const scope = {
    parent,
    addEventListener: (_: string, hear: (event: object) => void) => hears.add(hear),
    removeEventListener: (_: string, hear: (event: object) => void) => hears.delete(hear),
    encodeURIComponent,
    Image: class {
      naturalWidth = 3000
      naturalHeight = 30
      constructor() {
        pictures.push(this as never)
      }
    },
    OffscreenCanvas: class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return { canvas: this, drawImage: (_: object, x: number, y: number, w: number, h: number) => done.push(`painted ${w}x${h}`), getImageData: () => done.push('read') } // prettier-ignore
      }
    },
    document: { body: { append: () => done.push('shown') } },
  }
  const port = { onmessage: null as null | (() => void), postMessage: (what: unknown) => done.push(JSON.stringify(what)) }
  const say = (event: object) => [...hears].forEach((hear) => hear({ ports: [], ...event }))
  vm.runInNewContext(script, scope)
  say({ source: {}, data: '<svg/>', ports: [port] })
  say({ source: parent, data: null, ports: [port] })
  expect(pictures).toEqual([])
  say({ source: parent, data: '<svg>é</svg>', ports: [port] })
  say({ source: parent, data: '<svg/>', ports: [port] })
  expect(pictures.map(({ src }) => src)).toEqual(['data:image/svg+xml;charset=utf-8,%3Csvg%3E%C3%A9%3C%2Fsvg%3E'])
  expect([done, port.onmessage]).toEqual([[], null])
  pictures[0]!.onload()
  expect(done).toEqual(['painted 1200x12', 'read', 'shown', '{"width":3000,"height":30}'])
  port.onmessage!()
  expect(done.at(-1)).toBe('null')
  pictures[0]!.onerror()
  expect(done.at(-1)).toBe('"broken"')
}) // prettier-ignore
