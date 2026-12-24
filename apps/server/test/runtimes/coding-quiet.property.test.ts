import { StreamEventSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { attachRunMessage } from '../../src/domain/message-runs-turns.ts'
import { messageFromRow } from '../../src/domain/rooms-messages.ts'
import type { DomainEventDraft, Observation } from '../../src/hub/ingest.ts'
import { heard } from '../../src/runtimes/coding/heard.ts'
import {
  eventObservation,
  heardObservation,
  newTranslation,
  runningObservation,
  terminalObservation,
} from '../../src/runtimes/coding/translate.ts'
import type { CodingEvent, LineParser } from '../../src/runtimes/coding/types.ts'
import { NOW, storeRun } from '../engines/engines-helpers.ts'
import '../helpers/fast-check-seed.ts'
import { copyOf, engineSuite, turnFor } from '../score/engine-helpers.ts'

// RT.CC-10: since when a coding program is silent is one time, given by the server. The browser only counts from it, so what
// is checked here is what every window shows.

engineSuite()

const EVERY_MS = 5_000

const usage: CodingEvent = { kind: 'usage', inputTokens: 1, outputTokens: 1 }
const id = fc.constantFrom('a', 'b', 'c')
const step = fc.oneof(
  { weight: 3, arbitrary: id.map((callId) => ({ kind: 'open' as const, callId })) },
  { weight: 3, arbitrary: id.map((callId) => ({ kind: 'close' as const, callId })) },
  { weight: 2, arbitrary: fc.constant({ kind: 'text' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'usage' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'unshown' as const }) },
)
/** Silences from none to longer than any turn. */
const wait = fc.oneof(fc.nat(900), fc.nat(9_000), fc.nat(40 * 60_000))
const end = fc.constantFrom('completed', 'failed', 'cancelled', 'interrupted')

test('any order of records, steps, silences, Stop and restart: one time for every window, none while a step is open', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(step, wait), { maxLength: 25 }),
      wait,
      end,
      (steps, queued, how) => {
        const { db } = copyOf()
        const { turnId } = turnFor(db)
        storeRun(db, 'run', 'builder', 'codex')
        db.sqlite.exec("UPDATE runs SET status = 'queued' WHERE id = 'run'")
        db.tx((sqlite) => attachRunMessage(sqlite, turnId, 'run', NOW))
        const translation = newTranslation('run', 'builder', null, false)
        let now = Date.parse(NOW) + queued
        const at = () => new Date(now).toISOString()
        const row = () =>
          messageFromRow(
            db.sqlite
              .prepare(
                "SELECT * FROM messages WHERE id = (SELECT message_id FROM message_runs WHERE run_id = 'run')",
              )
              .get(),
          )
        /** The page that is open all the time. */
        let live = row().quietSince ?? null
        const told: string[] = []
        const apply = (observation: Observation) => {
          const drafts: DomainEventDraft[] = db.tx((sqlite) =>
            observation.apply({ sqlite, now: at() } as Parameters<Observation['apply']>[0]),
          )
          for (const draft of drafts) {
            if (draft.type !== 'message.progressed') continue
            const { data } = StreamEventSchema.parse({ seq: 1, ts: at(), ...draft })
            const { quietSince } = data as { quietSince?: string | null }
            expect(quietSince).not.toBeUndefined()
            live = quietSince!
            told.push(live ?? 'step')
          }
        }
        // It waits for a place: that is not silence of the program.
        expect(row().quietSince).toBeUndefined()
        apply(runningObservation(translation))
        const open = new Set<string>()
        let last = now
        const look = () => {
          const loaded = row().quietSince ?? null
          expect(loaded).toBe(live)
          expect(loaded === null).toBe(open.size > 0)
          if (loaded === null) return
          const behind = last - Date.parse(loaded)
          expect(behind).toBeGreaterThanOrEqual(0)
          expect(behind).toBeLessThan(EVERY_MS)
        }
        look()
        steps.forEach(([one, silence], index) => {
          now += silence
          // Nothing is written or sent while nothing comes.
          look()
          const events = told.length
          const [before, since] = [open.size > 0, live]
          last = now
          if (one.kind === 'unshown') apply(heardObservation(translation, index))
          else {
            const event: CodingEvent =
              one.kind === 'open'
                ? { kind: 'tool_start', callId: one.callId, tool: 'shell', preview: 'ls' }
                : one.kind === 'close'
                  ? { kind: 'tool_end', callId: one.callId, ok: true, preview: 'done' }
                  : one.kind === 'text'
                    ? { kind: 'text', text: 'word ' }
                    : usage
            apply(eventObservation(translation, event, index))
            if (one.kind === 'open') open.add(one.callId)
            if (one.kind === 'close') open.delete(one.callId)
          }
          look()
          // At most one event for a record, and only when a step opened or closed the silence, or every five seconds.
          const due = before !== open.size > 0 || (!before && now - Date.parse(since!) >= EVERY_MS)
          expect(told.length - events).toBe(due ? 1 : 0)
        })
        apply(
          terminalObservation(translation, { status: how, output: 'Done.', costKind: 'unknown' }),
        )
        expect(row()).toMatchObject({ streaming: false })
        expect(row().quietSince).toBeUndefined()
      },
    ),
    { numRuns: 60 },
  )
}, 120_000)

test('a record that shows nothing in the chat is heard, at most every five seconds; the others speak for themselves', () => {
  let now = 0
  let told = 0
  const parser: LineParser = {
    stats: { unknown: 0, malformed: 0 },
    parse: (line) => (line === 'shown' ? [usage] : []),
  }
  const one = heard(
    parser,
    () => told++,
    () => now,
  )
  expect(one.parse('shown')).toEqual([usage])
  expect(told).toBe(0)
  for (; now < 20_000; now += 100) expect(one.parse('odd')).toEqual([])
  expect(told).toBe(4)
})
