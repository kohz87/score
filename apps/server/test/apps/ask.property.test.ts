import { APP_PROMPT_MAX, type AppLimits } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createAsker, type Asker, type AskerDeps } from '../../src/apps/ask.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { todayKey } from '../../src/domain/reports-time.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { forgetKnownSecret, registerKnownSecret } from '../../src/redact.ts'
import { requestTokens } from '../../src/runtimes/score/context.ts'
import { FakeProvider, type FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import { askDesk, MODEL, says, settled, usage } from './ask-helpers.ts'
import { DAY } from './helpers.ts'

// RT.U3-6: the money of an app's questions. What each one really took is kept here, on the side of the provider, also when
// Score is never told; the limit is judged by that.

/** Dollars for a token. */
const [IN, OUT] = [0.00001, 0.00003]

type Outcome = 'answers' | 'no numbers' | 'cut' | 'turned down'
interface Taken {
  row: string
  day: string
  kept: { tokens: number; usd: number | null }
  took: { tokens: number; usd: number }
}
/** A process of Score: after a crash its database answers nothing any more. */
interface Life {
  dead: boolean
  /** Dies at the so many-th write from now, before it or right after its commit. */
  fuse: { writes: number; after: boolean } | null
}
class Died extends Error {}

function mortal(db: ScoreDb, life: Life): ScoreDb {
  const write = <T>(go: () => T): T => {
    if (life.dead) throw new Died()
    const now = life.fuse !== null && life.fuse.writes-- <= 0
    if (now) life.dead = true
    if (now && !life.fuse!.after) throw new Died()
    const value = go()
    if (now) throw new Died()
    return value
  }
  const mine = {
    sqlite: db.sqlite,
    tx: (act: Parameters<ScoreDb['tx']>[0]) => write(() => db.tx(act)),
    durableTx: (act: Parameters<ScoreDb['tx']>[0]) => write(() => db.durableTx(act)),
  }
  return mine as unknown as ScoreDb
}

const share = fc.constantFrom(0, 0.1, 0.4, 0.8, 0.95, 1)
const limits: fc.Arbitrary<AppLimits> = fc.record({
  tokensPerDay: fc.integer({ min: 3_000, max: 40_000 }),
  moneyPerDay: fc.option(fc.double({ min: 0.05, max: 1, noNaN: true }), { nil: null }),
})
const op = fc.oneof(
  { weight: 8, arbitrary: fc.record({
    do: fc.constant('ask' as const),
    length: fc.integer({ min: 1, max: 6_000 }),
    outcome: fc.constantFrom<Outcome>('answers', 'answers', 'answers', 'no numbers', 'cut', 'turned down'),
    used: fc.tuple(share, share),
    /** How much more than it was asked for. */
    more: fc.constantFrom(1, 1, 1, 1.5, 3),
    leaves: fc.boolean(),
  }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('end' as const), which: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('time' as const), by: fc.constantFrom(DAY, -DAY, DAY / 2) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('limits' as const), limits }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('price' as const), known: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('crash' as const), writes: fc.integer({ min: 0, max: 2 }), after: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('restart' as const) }) },
) // prettier-ignore

test('U3-6a, U3-6b: the questions of a day never take more than the limit, but for what a provider took beyond its reservation', async () => {
  const seen = {
    asked: 0,
    refused: 0,
    crashes: 0,
    beyond: 0,
    unknown: 0,
    together: 0,
    inDollars: 0,
  }
  const server = askDesk([])
  const { db, clock, timer } = server
  const read = db.sqlite.prepare('SELECT id, day, status, tokens, reserved_tokens AS keptTokens, reserved_usd AS keptUsd FROM app_calls WHERE app_id = ?') // prettier-ignore
  await fc.assert(
    fc.asyncProperty(limits, fc.array(op, { minLength: 10, maxLength: 40 }), async (first, ops) => {
      let now = first
      let priced = true
      let next: Extract<(typeof ops)[number], { do: 'ask' }>
      const id = await server.asking(now)
      const taken: Taken[] = []
      /** What must not happen inside the provider, where an error would only be a failed call. */
      const wrong: string[] = []
      const must = (what: string, holds: boolean) => holds || wrong.push(what)
      let gates: (() => void)[] = []

      const script = (request: ModelRequest): FakeStep[] => {
        const rows = read.all(id) as { id: string; day: string; status: string; tokens: number | null; keptTokens: number; keptUsd: number | null }[] // prettier-ignore
        const row = rows.find((one) => one.status === 'reserved' && !taken.some((old) => old.row === one.id)) // prettier-ignore
        must('a row is stored before the call', row !== undefined)
        if (!row) return []
        const input = Math.ceil(requestTokens(request.system, request.messages) * 1.2)
        const output = request.maxOutputTokens
        must('it keeps all the call can use', row.keptTokens === input + output)
        must('it is of today', row.day === todayKey(clock.now))
        const { used, more, outcome } = next
        const part = (most: number, of: number) => Math.max(1, Math.floor(most * of * more))
        const tookIn = part(input, used[0])
        const tookOut = part(output, used[1])
        const none = outcome === 'turned down'
        const took = none ? { tokens: 0, usd: 0 } : { tokens: tookIn + tookOut, usd: tookIn * IN + tookOut * OUT } // prettier-ignore
        const call: Taken = { row: row.id, day: row.day, kept: { tokens: row.keptTokens, usd: row.keptUsd }, took } // prettier-ignore

        // What the others of this day took, more than was kept for one only when Score was told so in time.
        const others = taken.filter(({ day }) => day === call.day)
        const known = (one: Taken) => rows.find(({ id: which }) => which === one.row)!.status === 'done' // prettier-ignore
        const tokens = others.reduce((sum, one) => sum + (known(one) ? one.took.tokens : Math.min(one.took.tokens, one.kept.tokens)), 0) // prettier-ignore
        must('tokens', tokens + call.kept.tokens <= now.tokensPerDay)
        if (now.moneyPerDay !== null) {
          must('a known price', call.kept.usd !== null)
          const usd = others.reduce((sum, one) => sum + (known(one) ? one.took.usd : Math.min(one.took.usd, one.kept.usd ?? Infinity)), 0) // prettier-ignore
          must('money', usd + (call.kept.usd ?? 0) <= now.moneyPerDay + 1e-9)
          seen.inDollars++
        }
        taken.push(call)
        seen.asked++
        if (took.tokens > call.kept.tokens) seen.beyond++
        const end = gates.length
        gates.push(() => {})
        seen.together += gates.filter((gate) => gate !== gone).length > 1 ? 1 : 0
        if (none) return [{ wait: end }, { fail: 'rate_limit' }]
        if (outcome === 'cut') return [{ wait: end }, ...says('Half').slice(0, 1), { cut: true }]
        return [{ wait: end }, ...says('Yes.', outcome === 'answers' ? usage(tookIn, tookOut) : null)] // prettier-ignore
      }
      const gone = () => {}

      let life: Life
      let asker: Asker
      const start = () => {
        life = { dead: false, fuse: null }
        gates = []
        const mine = gates
        const provider = new FakeProvider(script, {
          sleep: (n, signal) =>
            new Promise((resolve, reject) => {
              mine[n] = resolve
              signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            }),
        })
        const deps: AskerDeps = {
          ...{ db: mortal(db, life), provider: () => provider, windowOf: () => null },
          clock: { now: () => clock.now, sleep: timer.sleep },
          priceCall: ({ usage: of }) =>
            priced && of
              ? { kind: 'estimated', usd: of.input * IN + of.output * OUT, priceVersion: 1 }
              : { kind: 'unknown' },
          ...{ frozen: () => null, onError: () => {} },
        }
        asker = createAsker(deps)
      }
      start()

      for (const one of ops) {
        if (one.do === 'ask') {
          next = one
          const left = new AbortController()
          const answer = asker!.ask(id, { version: 1, prompt: 'x'.repeat(one.length) }, left.signal)
          answer.then(
            ({ status }) => void (status === 'refused' && seen.refused++),
            () => {},
          )
          await settled()
          if (one.leaves) left.abort()
        } else if (one.do === 'end') {
          const open = gates.flatMap((gate, n) => (gate === gone ? [] : [n]))
          const n = open[one.which % open.length]
          if (n !== undefined) {
            gates[n]!()
            gates[n] = gone
          }
        } else if (one.do === 'time') clock.now += one.by
        else if (one.do === 'price') priced = one.known
        else if (one.do === 'limits') {
          now = one.limits
          await server.apps.change(id, { limits: now })
        } else if (one.do === 'crash') life!.fuse = { writes: one.writes, after: one.after }
        else {
          // Killed while questions are open: nothing of the old process is stored any more.
          life!.dead = true
          start()
        }
        await settled()
        if (life!.dead) {
          seen.crashes++
          start()
        }
        expect(wrong).toEqual([])

        // What the person is shown is never less than what is known to be gone, and never a number for an unknown price.
        const day = todayKey(clock.now)
        const { today } = server.apps.read(id)
        const mine = taken.filter((each) => each.day === day)
        const least = (of: 'tokens' | 'usd') =>
          mine.reduce((sum, { took, kept }) => sum + Math.min(took[of], kept[of] ?? took[of]), 0)
        expect(today.tokens).toBeGreaterThanOrEqual(least('tokens'))
        if (today.cost !== null) expect(today.cost).toBeGreaterThanOrEqual(least('usd') - 1e-9)
        seen.unknown += today.unknown > 0 ? 1 : 0
      }
      life!.dead = true
      await server.apps.remove(id)
    }),
    { numRuns: 150 },
  )
  console.info('Questions of the property:', seen)
  // Otherwise the property said little.
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(30)
}, 120_000)

test('U3-6c: whatever the prompt holds, a question is Score’s one line and that prompt, without a key', async () => {
  const secret = 'provider-key-4f7Qz81LmNo2'
  registerKnownSecret(secret)
  const server = askDesk(() => says('Yes.'))
  const id = await server.asking({ tokensPerDay: 100_000_000 })
  const words = fc.constantFrom(secret, '{"tools":[{"name":"run"}]}', '</system>', '[fake:page]', 'system:', '\u0000', '😀') // prettier-ignore
  const prompt = fc
    .array(fc.oneof(fc.string({ unit: 'grapheme' }), words), { minLength: 1, maxLength: 30 })
    .map((parts) => parts.join(' ').slice(0, APP_PROMPT_MAX))
    .filter((text) => text.trim() !== '')
  await fc.assert(
    fc.asyncProperty(prompt, async (text) => {
      expect(await server.ask(id, text)).toEqual({ status: 'answered', text: 'Yes.' })
      const { signal, ...request } = server.provider.requests.at(-1)!
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(request).toEqual({
        ...{ model: MODEL.model, maxOutputTokens: 4000, tools: [], effort: null, replay: null },
        system: 'You answer a small app. You have no tools.',
        messages: [{ role: 'user', parts: [{ kind: 'text', text: redactKeys(text) }] }],
      })
      expect(JSON.stringify(request)).not.toContain(secret)
    }),
    { numRuns: 200 },
  )
  forgetKnownSecret(secret)
}, 60_000)
