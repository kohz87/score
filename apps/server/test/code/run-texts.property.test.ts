import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { CodeRunChanges } from '@score/contract'
import { madeUpKey } from '../score/files-helpers.ts'
import { changesPlace } from './changes-helpers.ts'
import { bytesOf, copiesIn, mortal, toolsOf, type Bytes, type Way } from './run-texts-helpers.ts'

// U4-12a: whatever a run of Score's own agent did with its file tools, whoever wrote in between, and whenever Score was killed:
// undoing gives back byte for byte what stood there before, or says why not and changes nothing.

const KEY = madeUpKey('Undo')
const FILES = ['a.md', 'b.sh'] as const
const text = fc.constantFrom('one\n', 'two\n', 'one\r\ntwo\r\n', '\uFEFFone\n', '', 'one\ntwo', `k=${KEY}\n`) // prettier-ignore
const start = fc.option(
  fc.oneof(
    { weight: 6, arbitrary: text.map((one) => Buffer.from(one)) },
    { weight: 1, arbitrary: fc.constant(Buffer.from([0x6f, 0xff, 0x0a])) },
  ),
)
const file = fc.constantFrom(...FILES)
const op = fc.oneof(
  { weight: 5, arbitrary: fc.record({ who: fc.constant('run'), file, text, edit: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ who: fc.constant('other'), file, text }) },
  { weight: 1, arbitrary: fc.record({ who: fc.constant('person'), file, text: fc.option(text) }) },
) as fc.Arbitrary<{
  who: 'run' | 'other' | 'person'
  file: (typeof FILES)[number]
  text: string | null
  edit?: boolean
}>
const way = fc.constantFrom<Way>('told', 'told', 'told', 'told', 'lost-done', 'lost-not')

/** What the run did to one file, as somebody sees it who only looks at the folder. */
interface Seen {
  before: Bytes
  left: Bytes
  mixed: boolean
  keys: boolean
}
const same = (a: Bytes, b: Bytes) => (a === null || b === null ? a === b : a.equals(b))
const hasKey = (bytes: Bytes) => bytes?.includes(KEY) ?? false

test('U4-12a: undo gives back what stood before, byte for byte, or refuses with a sentence and changes nothing', async () => {
  const p = changesPlace()
  const place = (name: string) => path.join(p.at.own, name)
  const now = () => FILES.map((name) => bytesOf(place(name)))
  const met = { undone: 0, back: 0, refused: 0, killed: 0, afterKill: 0, mixed: 0, key: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.record({ a: start, b: start }),
      fc.array(op, { minLength: 1, maxLength: 7 }),
      fc.array(way, { minLength: 8, maxLength: 8 }),
      fc.option(fc.record({ at: fc.integer({ min: 1, max: 16 }), after: fc.boolean() })),
      fc.boolean(),
      async (first, ops, ways, kill, told) => {
        for (const [name, bytes] of [
          [FILES[0], first.a],
          [FILES[1], first.b],
        ] as const) {
          // prettier-ignore
          fs.rmSync(place(name), { force: true })
          if (bytes) fs.writeFileSync(place(name), bytes)
          if (bytes) fs.chmodSync(place(name), name === 'b.sh' ? 0o755 : 0o640)
        }
        const turn = await p.turn()
        const { life, step } = mortal(kill?.at ?? 0, kill?.after ?? false)
        const pending = [...ways]
        let lost = false
        const next = () => {
          const one = pending.shift() ?? 'told'
          lost ||= one !== 'told'
          return one
        }
        const run = toolsOf(p, turn.runId, next, step)
        const other = toolsOf(p, `${turn.runId}-other`)
        const seen = new Map<string, Seen>()

        const planned = new Set<string>()
        for (const { who, file: name, text: to, edit } of ops) {
          // Whoever writes exactly what a write was to put there that nobody knows the end of can't be told from it.
          if (who !== 'run' && (life.over || lost) && planned.has(`${name} ${to}`)) continue
          if (who === 'person') {
            if (to === null) fs.rmSync(place(name), { force: true })
            else fs.writeFileSync(place(name), to)
            continue
          }
          if (who === 'other') {
            await other.read(name)
            await other.write(name, to!)
            continue
          }
          if (life.over) continue
          planned.add(`${name} ${to}`)
          const was = bytesOf(place(name))
          const wasText = was?.toString('utf8') ?? ''
          let wrote = false
          try {
            const part = wasText.slice(0, 3)
            if (edit && part !== '') wrote = (await run.edit(name, wasText, to!)).state !== 'error'
            else {
              await run.read(name)
              wrote = (await run.write(name, to!)).state !== 'error'
            }
          } catch {
            // Killed.
          }
          const is = bytesOf(place(name))
          const old = seen.get(name)
          // The same text again is a write too: what stood before is that text.
          if (same(was, is) && !(wrote && is?.toString('utf8') === to)) continue
          seen.set(name, {
            before: old ? old.before : was,
            left: is,
            mixed: (old?.mixed ?? false) || (old !== undefined && !same(old.left, was)),
            keys: (old?.keys ?? false) || hasKey(was) || hasKey(is),
          })
          if (told && !life.over) await p.frame(turn.runId, name, `Edited ${name}`)
        }
        await p.h.finish(turn, 'Done.')
        if (life.over) met.killed += 1

        const here = now()
        const answer = await p.h.send('GET', p.url(turn.messageId))
        const card = answer.statusCode === 200 ? answer.json<CodeRunChanges>() : null
        const undo = await p.go(turn.messageId, 'undone')
        const changed = [...seen]
        const can =
          changed.some(([, one]) => !same(one.before, one.left)) &&
          changed.every(
            ([name, one]) => same(bytesOf(place(name)), one.left) || undo.statusCode === 200,
          ) && // prettier-ignore
          changed.every(([, one]) => !one.mixed && !one.keys)
        if (undo.statusCode !== 200) {
          met.refused += 1
          if (changed.some(([, one]) => one.mixed)) met.mixed += 1
          if (changed.some(([, one]) => one.keys)) met.key += 1
          expect(now()).toEqual(here)
          expect(card === null || card.state === 'changed' || card.reason !== null).toBe(true)
          // A write whose end nobody told, or a no-change, may be judged more strictly than what the folder shows.
          const strict = lost || ops.some((one) => hasKey(Buffer.from(one.text ?? '')))
          if (can && !strict && ops.every((one) => one.who === 'run')) expect(card).toBe('undone')
          return
        }
        met.undone += 1
        if (life.over) met.afterKill += 1
        expect(card?.state).toBe('stands')
        const wanted = FILES.map((name, n) => (seen.has(name) ? seen.get(name)!.before : here[n]!))
        expect(now()).toEqual(wanted)
        for (const [n, name] of FILES.entries())
          if (first[n === 0 ? 'a' : 'b'] && wanted[n] && ops.every((one) => one.who === 'run'))
            expect(fs.statSync(place(name)).mode & 0o777).toBe(n === 1 ? 0o755 : 0o640)
        // And back again.
        const back = await p.go(turn.messageId, 'stands')
        expect(back.json()).toMatchObject({ state: 'stands' })
        expect(now()).toEqual(here)
        met.back += 1
      },
    ),
    { numRuns: 500 },
  )
  expect(p.at.errors).toEqual([])
  expect(copiesIn(p.at.home).some((copy) => copy.includes(KEY))).toBe(false)
  expect(copiesIn(p.at.home).length).toBeGreaterThan(50)
  for (const count of Object.values(met)) expect(count).toBeGreaterThan(10)
}, 120_000)
