import { heavySvg } from '@score/contract'
import fastify from 'fastify'
import fc from 'fast-check'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import vm from 'node:vm'
import { beforeAll, expect, test } from 'vitest'
import { DIAGRAM_WORKER, registerDiagramFrame } from '../../src/http/diagram-frame.ts'

// Decision 284: Mermaid runs in a worker of a page that reaches nothing, and gives back an SVG that is only a picture.

const LIBRARY = new URL('../../../web/node_modules/mermaid/dist/mermaid.min.js', import.meta.url)
type Answer = { n: number; svg?: string; width?: number; height?: number; why?: string }
let draw: (text: string, dark?: boolean) => Promise<Answer>

/** The same two texts as in the browser's worker: no document, no network, only messages. */
beforeAll(() => {
  let answered: (answer: Answer) => void
  const scope = vm.createContext({ postMessage: (answer: Answer) => answered(answer), setTimeout, clearTimeout, structuredClone, URL, TextEncoder, TextDecoder, performance }) // prettier-ignore
  vm.runInContext('globalThis.self = globalThis', scope)
  vm.runInContext(fs.readFileSync(LIBRARY, 'utf8') + DIAGRAM_WORKER, scope)
  let n = 0
  draw = (text, dark = false) =>
    new Promise((done) => {
      answered = done
      void (scope['onmessage'] as (event: object) => void)({ data: { n: ++n, text, dark } })
    })
})

test('the frame reaches nothing, and runs only its own script and the worker it makes', async () => {
  const app = fastify()
  registerDiagramFrame(app)
  const answer = await app.inject('/api/diagram-frame')
  const policy = String(answer.headers['content-security-policy']).split('; ')
  const [, script] = /<script>([\s\S]*)<\/script>$/.exec(answer.body)!
  const hash = createHash('sha256').update(script!).digest('base64')
  expect(policy).toEqual([
    ...['sandbox allow-scripts', "default-src 'none'", `script-src 'sha256-${hash}' blob:`],
    ...['worker-src blob:', "connect-src 'none'", "form-action 'none'", "base-uri 'none'"],
    "frame-ancestors 'self'",
  ])
  expect(answer.headers['connection-allowlist']).toBe('()')
  // Mermaid cleans what it writes; that a later version goes on doing so is asked for by name.
  expect(DIAGRAM_WORKER).toContain("securityLevel: 'strict', theme")
  await app.close()
})

test('a diagram becomes a picture with a size, in the colours that were asked for', async () => {
  const text = 'flowchart LR\n  A[Order] --> B{In stock?}'
  const [light, dark] = [await draw(text), await draw(text, true)]
  expect(light.svg).toMatch(/^<svg/)
  expect(light.svg).toContain('In stock?')
  expect([light.width! > 50, light.height! > 20]).toEqual([true, true])
  expect(dark.svg).not.toBe(light.svg)
  // Read by more than browsers once it is saved.
  expect(light.svg).not.toContain('var(--')
})

test.each([
  ['a mistake', 'flowchart LR\n  A --> ((', 'mistake'],
  ['no diagram', 'hello', 'mistake'],
  ['too many lines between', `flowchart LR\n${'  A --> B\n'.repeat(3000)}`, 'large'],
  ['too long', `flowchart LR\n${'%% words\n'.repeat(4000)}  A --> B`, 'large'],
])('%s is said, and the next one is drawn all the same', async (_, text, why) => {
  expect((await draw(text)).why).toBe(why)
  expect((await draw('flowchart LR\n  A --> B')).svg).toMatch(/^<svg/)
})

const hostile = fc.constantFrom(
  ...['click A call alert(1)', 'click A href "javascript:alert(1)"', 'click A "https://example.com" _blank'],
  ...['B["<img src=x onerror=alert(1)>"]', 'B["<script>alert(1)</script>"]', 'B["<iframe src=//a></iframe>"]'],
  ...['style A fill:url(https://example.com/a.png)', 'classDef x background-image:url(//example.com)'],
  ...['%%{init: {"securityLevel": "loose", "htmlLabels": true}}%%', 'C[<a href="//example.com">x</a>]'],
  ...['A --> B', 'B --> C', '%% words'],
) // prettier-ignore
test('whatever a diagram holds, its picture has no script, no link and no address', async () => {
  let drawn = 0
  await fc.assert(
    fc.asyncProperty(fc.array(hostile, { maxLength: 6 }), fc.boolean(), async (lines, above) => {
      const text = above ? [...lines, 'flowchart LR', 'A --> Z'] : ['flowchart LR', 'A --> Z', ...lines] // prettier-ignore
      const { svg, why } = await draw(text.join('\n'))
      if (svg === undefined) return void expect(['mistake', 'large']).toContain(why)
      drawn++
      expect(svg).not.toMatch(/<(?:script|iframe|foreignObject|image|img|a)[\s>]/i)
      expect(svg).not.toMatch(
        /\son\w+\s*=|javascript:|(?:href|src)\s*=\s*["'](?!#)|url\(\s*["']?(?!#)/i,
      )
      expect(heavySvg(svg)).toBe(false)
    }),
    { numRuns: 150 },
  )
  expect(drawn).toBeGreaterThan(20)
}, 60_000)
