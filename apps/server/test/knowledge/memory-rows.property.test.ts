import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { factOf, factsOf } from '../../src/knowledge/memory/lines.ts'
import { MEMORY_ROOM } from '../../src/knowledge/memory/plan.ts'
import '../helpers/fast-check-seed.ts'
import { gitOut, type Harness } from './helpers.ts'
import { gitHolds, lookAt, memoryWorld, PERSON, reopen, tell, WORK } from './memory-helpers.ts'

// RT.U2-13, 1: the rows of an older Score become notes once and whole, also after a stop at any point.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})

const at = (n: number) =>
  new Date(Date.parse('2026-11-01T00:00:00.000Z') + n * 60_000).toISOString()
interface Row {
  text: string
  person: boolean
  byAgent: boolean
}
const put = (db: ScoreDb, rows: readonly Row[], agentId = 'builder') =>
  rows.forEach(({ text, person, byAgent }, n) =>
    db.sqlite
      .prepare(
        'INSERT INTO score_memory (id, agent_id, text, written_by, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        `${person ? 'u' : 'm'}-${(n + (agentId === 'builder' ? 0 : 1000)).toString(16).padStart(12, '0')}`,
        ...([
          agentId,
          text,
          byAgent ? 'agent' : 'person',
          byAgent ? `sr_${n}` : null,
          at(n),
        ] as const),
      ),
  )
const row = fc
  .record({
    text: fc.oneof(
      fc.stringMatching(/^[a-z][a-z .,\n-]{0,60}$/),
      fc.nat(5).map((n) => `${n} ${'word '.repeat(n * 60)}`),
      fc.nat(3).map((n) => `${n} ${'😀'.repeat(1990)}`),
    ),
    person: fc.boolean(),
    byAgent: fc.boolean(),
  })
  .filter(({ text }) => factOf(text) !== '')

test('every fact arrives once, with its date and writer, wherever Score stopped, and the rows are gone', async () => {
  let spilled = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(row, { minLength: 1, maxLength: 25 }),
      fc.constantFrom(null, 'before files', 'after a file', 'before rows go'),
      async (rows, stop) => {
        const world = (h = await memoryWorld())
        put(world.db, rows)
        put(world.db, rows.slice(0, 2), 'reviewer')
        const runtime = world.vault as unknown as Record<string, (...args: never[]) => unknown>
        const breakAt = (name: string, after: boolean) => {
          const real = runtime[name]!.bind(world.vault)
          let once = true
          runtime[name] = async (...args) => {
            const done = after ? await real(...args) : undefined
            if (once) {
              once = false
              throw new Error('Score stops here')
            }
            return after ? done : real(...args)
          }
        }
        if (stop === 'before files') breakAt('atomicWrite', false)
        if (stop === 'after a file') breakAt('atomicWrite', true)
        if (stop === 'before rows go') breakAt('publish', false)
        await world.vault.moveRows()
        await reopen(world)
        expect(world.db.sqlite.prepare('SELECT * FROM score_memory').all()).toEqual([])
        const look = lookAt(world)!
        const want = [...new Set(rows.map(({ text }) => factOf(text)))]
        const facts = look.files.flatMap(({ body }) => factsOf(body))
        expect([...facts].sort()).toEqual([...want, ...twoSides(rows)].sort())
        expect(look.used).toBeLessThanOrEqual(MEMORY_ROOM)
        expect([...look.leftOut]).toEqual([])
        if (look.files.some(({ name }) => name === 'Earlier notes')) spilled += 1
        expect(
          lookAt(world, 'reviewer')!.files.flatMap(({ body }) => factsOf(body)).length,
        ).toBeGreaterThan(0)
        // The first time a fact stands in the history is the date it was noted.
        for (const { path: rel } of look.files) {
          const items = await world.vault.history(rel)
          for (const item of items) {
            expect(item.author === 'outside').toBe(false)
            expect(item.at.startsWith('2026-11-01')).toBe(true)
          }
        }
        await world.cleanup()
        h = undefined
      },
    ),
    { numRuns: 40 },
  )
  expect(spilled).toBeGreaterThan(0)
}, 120_000)

/** The same words about the work and about the person are two facts. */
function twoSides(rows: readonly Row[]): string[] {
  const of = (person: boolean) =>
    new Set(rows.filter((one) => one.person === person).map(({ text }) => factOf(text)))
  const [mine, work] = [of(true), of(false)]
  return [...mine].filter((fact) => work.has(fact))
}

test('chat summaries of an older Score: out of Git’s next commits, in their new place, with their history, and old links work', async () => {
  const world = (h = await memoryWorld({ 'Plans.md': 'x\n' }))
  await world.vault.close()
  const old = path.join(world.vaultDir, 'Memory/builder/2026/11')
  fs.mkdirSync(old, { recursive: true })
  const list =
    '# Memory of builder, 2026-11\n\nScore writes this list. Change a note’s `weight` (1–5).\n'
  fs.writeFileSync(path.join(old, 'index.md'), list)
  fs.writeFileSync(path.join(old, '2026-11-03 Plans.md'), 'First words\n')
  fs.rmSync(path.join(world.vaultDir, '.git/info/exclude'))
  gitOut(world.vaultDir, 'add', '-A')
  gitOut(world.vaultDir, 'commit', '-qm', 'one')
  fs.writeFileSync(path.join(old, '2026-11-03 Plans.md'), 'Second words\n')
  gitOut(world.vaultDir, 'commit', '-qam', 'two')
  await reopen(world)
  const now = 'Memory/builder/Chat summaries/2026-11-03 Plans.md'
  expect((await world.vault.readNote('Memory/builder/2026/11/2026-11-03 Plans.md')).path).toBe(now)
  expect(fs.existsSync(path.join(world.vaultDir, 'Memory/builder/2026'))).toBe(false)
  expect(gitOut(world.vaultDir, 'ls-files')).not.toContain('Memory')
  const items = await world.vault.history(now)
  expect(items.map(({ message }) => message)).toEqual([
    'Corrected “Second words”',
    'Wrote the note',
  ])
  expect(await world.vault.version(now, items[1]!.commit)).toMatchObject({ body: 'First words\n' })
  expect(gitHolds(world.vaultDir, 'First words')).toBe(true)
  await world.vault.forgetNote(now)
  for (const words of ['First words', 'Second words'])
    expect(gitHolds(world.vaultDir, words)).toBe(false)
  // A second start finds nothing to do.
  const head = gitOut(world.vaultDir, 'rev-parse', 'HEAD')
  await reopen(world)
  expect(gitOut(world.vaultDir, 'rev-parse', 'HEAD')).toBe(head)
})

test('new facts join notes that are there, and the notes keep what the person wrote', async () => {
  const world = (h = await memoryWorld())
  await tell(world, 'Uses tabs')
  put(world.db, [
    { text: 'Uses tabs', person: false, byAgent: false },
    { text: 'Reads fast', person: true, byAgent: false },
  ])
  await world.vault.moveRows()
  const bodies = Object.fromEntries(lookAt(world)!.files.map(({ name, body }) => [name, body]))
  expect(bodies).toEqual({ [WORK]: '- Uses tabs\n', [PERSON]: '- Reads fast\n' })
})
