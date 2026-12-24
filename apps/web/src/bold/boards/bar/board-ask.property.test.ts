import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import { BoardAsk, leftOf } from './board-ask.ts'

beforeEach(() => window.localStorage.clear())

const words = fc.string({ maxLength: 12 })
const step = fc.oneof(
  fc.record({ does: fc.constant('type on' as const), words }),
  fc.record({ does: fc.constant('replace' as const), words }),
  fc.record({ does: fc.constant('send' as const), agent: fc.constantFrom('builder', 'designer') }),
  fc.record({ does: fc.constant('answer' as const), arrives: fc.boolean() }),
  fc.record({ does: fc.constant('reload' as const) }),
)

test('nothing typed is lost and nothing is asked twice, in any order of typing, asking, failing and reloading', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
      window.localStorage.clear()
      let ask = new BoardAsk('board-1')
      /** The request on its way: how it ends, and what the field held when it left. */
      let way: { end: (arrives: boolean) => void; sent: string; done: Promise<boolean> } | null =
        null
      /** What the field must hold. */
      let text = ''
      const tried = new Map<string, string>()
      let failed: { of: string; key: string } | null = null
      const type = (next: string) => {
        text = next
        ask.type(next)
      }
      for (const one of steps) {
        if (one.does === 'type on') type(text + one.words)
        else if (one.does === 'replace') type(one.words)
        else if (one.does === 'send') {
          const sent = text
          let end: ((arrives: boolean) => void) | null = null
          const done = ask.send(
            one.agent,
            (typed) => typed.trim(),
            (request, key) => {
              const of = `${one.agent} ${request}`
              // The same ask again has the same key; another one never has a key that was used.
              if (failed?.of === of) expect(key).toBe(failed.key)
              else expect(tried.has(key)).toBe(false)
              tried.set(key, of)
              failed = { of, key }
              return new Promise((resolve, reject) => {
                end = (arrives) => (arrives ? resolve(null) : reject(new Error('cut')))
              })
            },
            () => 'It didn’t arrive.',
          )
          if (way || !sent.trim()) {
            expect(end).toBeNull()
            expect(await done).toBe(false)
          } else way = { end: end!, sent, done }
        } else if (one.does === 'answer' && way) {
          way.end(one.arrives)
          expect(await way.done).toBe(one.arrives)
          if (one.arrives) {
            text = leftOf(text, way.sent)
            failed = null
          }
          expect(ask.now().problem).toBe(one.arrives ? null : 'It didn’t arrive.')
          way = null
        } else if (one.does === 'reload' && !way) {
          ask = new BoardAsk('board-1')
          failed = null
        }
        expect(ask.now().text).toBe(text)
        expect(ask.now().sending).toBe(way !== null)
      }
    }),
  )
})

test('of what is in the field when an ask arrives, only the words that were asked go', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), fc.string(), fc.string(), (sent, since, other) => {
      fc.pre(sent.trim() !== '')
      expect(leftOf(sent, sent)).toBe('')
      const left = leftOf(sent + since, sent)
      expect(left).toBe((sent + since).trim() === sent.trim() ? '' : since.trimStart())
      if (!other.startsWith(sent) && other.trim() !== sent.trim())
        expect(leftOf(other, sent)).toBe(other)
    }),
  )
})
