import fc from 'fast-check'
import { expect, test } from 'vitest'
import { registerKnownSecret } from '../../src/redact.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import {
  chatTexts,
  closeAll,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  rows,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const cut = (text: string, sizes: number[]): string[] => {
  const pieces: string[] = []
  let rest = text
  for (let i = 0; rest; i++) {
    const size = sizes[i % sizes.length]!
    pieces.push(rest.slice(0, size))
    rest = rest.slice(size)
  }
  return pieces
}

test('13 #15: no key in the transcript, the chat, the thinking, the events, the run or a request', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        anyKey.map((key) => ({ key, known: true })),
        shapedKey.map((key) => ({ key, known: false })),
      ),
      fc.array(fc.integer({ min: 1, max: 40 }), { minLength: 1, maxLength: 5 }),
      fc.constantFrom('reply', 'cut', 'stop'),
      async ({ key, known }, sizes, end) => {
        if (known) registerKnownSecret(key)
        const made = copyOf()
        const { db } = made
        const pieces = cut(`I found ${key} in the file `, sizes)
        const scripts = (): FakeStep[] => [
          ...pieces.map((text): FakeStep => ({ event: { kind: 'thinking', text } })),
          ...pieces.map((text): FakeStep => ({ event: { kind: 'text', text } })),
          end === 'reply'
            ? { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } }
            : end === 'cut'
              ? { cut: true }
              : { hang: true },
        ]
        db.sqlite
          .prepare("INSERT INTO agent_profile_texts VALUES ('builder', 'persona', 1, ?, '')")
          .run(`Use ${key} here`)
        const { engine, provider } = engineOn(made, { scripts })
        const { runId } = await engine.startRun(turnFor(db, 'builder', `My key is ${key} now`))
        if (end === 'stop') {
          await expect.poll(() => chatTexts(db, runId).join('')).toContain('in the file')
          await engine.stopRun({ agentId: 'builder', runId })
        }
        await ended(db, runId)
        const places = {
          entries: rows(db, 'SELECT parts AS value FROM score_entries'),
          messages: rows(db, 'SELECT parts AS value FROM messages'),
          thinking: rows(db, 'SELECT text AS value FROM run_thinking'),
          events: rows(db, 'SELECT data AS value FROM events'),
          runs: rows(db, "SELECT COALESCE(output, '') || COALESCE(error, '') AS value FROM runs"),
          requests: provider.requests.map(({ system, messages }) => ({
            value: JSON.stringify({ system, messages }),
          })),
        }
        // In JSON a quote or a backslash of the key is written with one more.
        const written = [key, JSON.stringify(key).slice(1, -1)]
        const leaks = Object.entries(places).filter(([, found]) =>
          found.some(({ value }) => written.some((form) => String(value).includes(form))),
        )
        expect(leaks.map(([place]) => place)).toEqual([])
        expect(places.thinking).toHaveLength(1)
        expect(places.entries).toHaveLength(2)
        for (const { value } of places.entries) expect(value).toContain('[redacted]')
        await closeAll()
      },
    ),
    { numRuns: 60 },
  )
})

test('no first part of a key Score holds stays when a reply stops in the middle of it (R2-5g)', async () => {
  await fc.assert(
    fc.asyncProperty(
      anyKey,
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.array(fc.integer({ min: 1, max: 40 }), { minLength: 1, maxLength: 5 }),
      fc.constantFrom('stop', 'cut', 'length', 'close'),
      async (key, share, sizes, end) => {
        registerKnownSecret(key)
        const made = copyOf()
        const { db } = made
        const part = key.slice(0, 4 + Math.floor(share * (key.length - 5)))
        const pieces = cut(`I found ${part}`, sizes)
        let shown = ''
        let sent = false
        const last: Record<typeof end, FakeStep> = {
          stop: { hang: true },
          close: { hang: true },
          cut: { cut: true },
          length: {
            event: { kind: 'finish', reason: 'length', calls: [], usage: USAGE, state: null },
          },
        }
        // The real loop: it knows what a reply at its length limit is.
        const { engine } = engineOn(made, {
          runTurn: (spec, parts) =>
            runTurn(spec, {
              ...parts,
              store: {
                ...parts.store,
                show: async (text) => {
                  await parts.store.show(text)
                  shown += text
                  sent = shown.length === `I found ${part}`.length
                },
              },
            }),
          scripts: () => [
            ...pieces.map((text): FakeStep => ({ event: { kind: 'thinking', text } })),
            ...pieces.map((text): FakeStep => ({ event: { kind: 'text', text } })),
            last[end],
          ],
        })
        const { runId } = await engine.startRun(turnFor(db))
        if (end === 'stop' || end === 'close') {
          await expect.poll(() => sent, { interval: 1 }).toBe(true)
          if (end === 'stop') await engine.stopRun({ agentId: 'builder', runId })
          else await engine.close()
        }
        await ended(db, runId)
        const head = part.slice(0, 4)
        const written = [head, JSON.stringify(head).slice(1, -1)]
        const reply = [
          entriesOf(db, runId).at(-1)!.join(' '),
          chatTexts(db, runId)[0]!,
          String(rows(db, 'SELECT text FROM run_thinking')[0]!['text']),
          String(rows(db, 'SELECT output FROM runs')[0]!['output']),
        ]
        for (const text of reply) {
          expect(text).toMatch(/I found \[redacted\]$/)
          expect(text.includes(part)).toBe(false)
        }
        const events = rows(db, 'SELECT data FROM events').map((row) => String(row['data']))
        for (const form of written)
          expect(events.some((data) => data.includes(`I found ${form}`))).toBe(false)
        await closeAll()
      },
    ),
    { numRuns: 60 },
  )
})
