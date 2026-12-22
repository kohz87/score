import fc from 'fast-check'
import { expect, test } from 'vitest'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { closeAll, copyOf, ended, engineOn, engineSuite, turnFor, USAGE } from './engine-helpers.ts'
import {
  chatOn,
  marks,
  PLAIN,
  withoutMarks,
  type Chat,
  type Crash,
  type Shape,
} from './rewind-helpers.ts'

engineSuite()

type Act =
  | { do: 'turn'; shape: Shape; late: boolean }
  | { do: 'summary'; pick: number }
  | { do: 'undo'; pick: number; crash: Crash }

const shape: fc.Arbitrary<Shape> = fc.record({
  end: fc.constantFrom('completed', 'completed', 'failed', 'cancelled', 'interrupted', 'never'),
  text: fc.option(fc.constantFrom('Fine.', 'Here it is.'), { freq: 4 }),
  tools: fc.array(fc.integer({ min: 1, max: 3 }), { maxLength: 2 }),
  cut: fc.boolean(),
})
const pick = fc.nat(100)
const turn = fc.record({ do: fc.constant('turn' as const), shape, late: fc.boolean() })
const summary = fc.record({ do: fc.constant('summary' as const), pick })
const undo = fc.record({
  ...{ do: fc.constant('undo' as const), pick },
  crash: fc.constantFrom<Crash>('no', 'no', 'then again', 'then on'),
})
const any = fc.oneof(
  { weight: 5, arbitrary: turn },
  { weight: 2, arbitrary: summary },
  { weight: 2, arbitrary: undo },
)
/** Half of them end by going back past a summary, or to a place behind it. */
const acts: fc.Arbitrary<Act[]> = fc
  .tuple(
    fc.array<Act>(any, { minLength: 3, maxLength: 12 }),
    fc.oneof(fc.constant([]), fc.tuple(turn, summary, turn, undo)),
  )
  .map(([some, last]) => [...some, ...last])

/** Plays it. A `late` turn starts only after the person's next message, so its time is its reply's. */
async function play(chat: Chat, script: readonly Act[]): Promise<void> {
  let n = 0
  let waiting: string | null = null
  const say = () => chat.say(`m${(n += 1)}`)
  const settle = async () => {
    if (waiting !== null) await chat.answer(waiting)
    waiting = null
  }
  for (const act of script) {
    if (act.do === 'turn') {
      const id: string = waiting ?? say()
      waiting = act.late ? say() : null
      await chat.answer(id, act.shape)
    } else if (act.do === 'summary') {
      const live = chat.events.filter((event) => event.shape && !event.undone)
      if (live.length > 0) chat.summary(`s${(n += 1)}`, live[act.pick % live.length]!.id)
    } else {
      await settle()
      const mine = chat.mine()
      if (mine.length > 0) chat.undo(mine[act.pick % mine.length]!, act.crash)
    }
  }
  await settle()
}

/** What a real turn asks the provider now. */
async function nextRequest(chat: Chat) {
  const { engine, provider, errors } = engineOn(chat, {
    runTurn,
    scripts: () => [
      { event: { kind: 'text', text: 'Fine.' } },
      { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
    ],
  })
  const { runId } = await engine.startRun(turnFor(chat.db, 'builder', 'and now?'))
  expect(await ended(chat.db, runId)).toMatchObject({ status: 'completed' })
  expect(errors).toEqual([])
  return { ...provider.requests[0]!, signal: null }
}

test('13 #21, R4-2a, R4-2c: after any rewinds the model gets what it would get if the undone turns never happened', async () => {
  const seen = { undone: 0, summaryUndone: 0, summaryKept: 0, oldTextBack: 0, tools: 0, crashed: 0 }
  await fc.assert(
    fc.asyncProperty(acts, async (script) => {
      const chat = chatOn(copyOf())
      await play(chat, script)
      const plain = chatOn(copyOf())
      for (const { id, shape, covers, undone } of chat.events) {
        if (undone) continue
        if (shape) await plain.turn(id, shape)
        else plain.summary(id, covers!)
      }
      expect(chat.read()).toEqual(plain.read())
      const request = await nextRequest(chat)
      expect(request).toEqual(await nextRequest(plain))
      // Each call is directly followed by its results, and no result is alone.
      let open: string[] = []
      for (const { parts } of request.messages) {
        const results = parts.flatMap((part) => (part.kind === 'tool_result' ? [part.callId] : []))
        expect(results).toEqual(open)
        open = parts.flatMap((part) => (part.kind === 'tool_call' ? [part.callId] : []))
        seen.tools += results.length
      }
      expect(open).toEqual([])
      const summaries = chat.events.filter((event) => !event.shape)
      const [gone, kept] = [true, false].map((undone) =>
        summaries.filter((s) => s.undone === undone),
      )
      seen.undone += Number(chat.events.some((event) => event.undone))
      seen.summaryUndone += Number(gone!.length > 0)
      seen.summaryKept += Number(kept!.length > 0 && chat.events.some((event) => event.undone))
      const covered = (id: string) => chat.events.find((event) => event.id === id)!
      seen.oldTextBack += Number(
        kept!.length === 0 && gone!.some((s) => !covered(s.covers!).undone),
      )
      seen.crashed += Number(script.some((act) => act.do === 'undo' && act.crash !== 'no'))
      await closeAll()
    }),
    { numRuns: 100 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 120_000)

test('R4-2b: for every message a person may choose, the chat and the transcript count the same turns, or nothing happens', async () => {
  const seen = { some: 0, none: 0 }
  await fc.assert(
    fc.asyncProperty(acts, async (script) => {
      const chat = chatOn(copyOf())
      await play(chat, script)
      const before = [withoutMarks(chat.db), marks(chat.db, chat.sessionId)]
      const known = chat.events.some((event) => event.shape)
      for (const id of chat.mine()) {
        const { turns, sinceMs } = chat.db.read((sqlite) => chat.scopeOf(sqlite, id))
        for (const asked of [turns - 1, turns, turns + 1]) {
          const answer = chat.rewind({ turns: asked, sinceMs, dryRun: true })
          if (asked === turns && turns > 0) expect(answer).toEqual({ status: 'ready' })
          else {
            const reason = known ? 'turn_count_mismatch' : 'no_session'
            expect(answer).toEqual({ status: 'skipped', reason })
            expect(chat.rewind({ turns: asked, sinceMs })).toEqual(answer)
          }
        }
        seen[turns > 0 ? 'some' : 'none'] += 1
      }
      expect([withoutMarks(chat.db), marks(chat.db, chat.sessionId)]).toEqual(before)
      await closeAll()
    }),
    { numRuns: 60, examples: [[[{ do: 'turn', shape: { ...PLAIN, end: 'never' }, late: false }]]] },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 120_000)
