import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { factOf } from '../../src/knowledge/memory/lines.ts'
import { blankNote } from '../../src/runtimes/score/blank-note.ts'
import { copyOf, engineSuite, rows } from './engine-helpers.ts'
import { factsIn, memoryEngine, withMemory } from './memory-tools-helpers.ts'
import { answersIn, reply } from './team-helpers.ts'

// R4-5f: a person deletes a note the agent wrote. Its text goes from the calls that wrote it, and nothing else changes in any
// table. The chats are played by the real engine, loop, gate and memory tools.

engineSuite()
withMemory()

type Row = Record<string, unknown>
/** Every table; of the search index what it holds, not the pages it keeps that in. */
const dump = (db: ScoreDb): Record<string, Row[]> =>
  Object.fromEntries(
    rows(
      db,
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'message_fts_%' AND name NOT LIKE 'knowledge%' ORDER BY name",
    ).map(({ name }) => [String(name), rows(db, `SELECT * FROM "${String(name)}"`)]),
  )

type Args = { text?: string; about?: string; note?: string; other?: string }
type Part = { kind: string; name?: string; tool?: string; args?: unknown }
const BLANK = '[deleted]'
const isNote = (args: Args, note: string) => factOf(args.text ?? '') === note
const blanked = (args: Args, note: string) => (isNote(args, note) ? { ...args, text: BLANK } : args)
/** The same rows with that one text taken out, worked out from the rows alone. */
function expected(before: Record<string, Row[]>, agentId: string, note: string) {
  const runs = new Set(before['runs']!.filter((r) => r['profile'] === agentId).map((r) => r['id']))
  const messages = new Set(
    before['message_runs']!.filter((r) => runs.has(r['run_id'])).map((r) => r['message_id']),
  )
  const parts = (row: Row, change: (part: Part) => Part) => ({
    ...row,
    parts: JSON.stringify((JSON.parse(String(row['parts'])) as Part[]).map(change)),
  })
  const preview = (text: unknown) => JSON.stringify(blanked(JSON.parse(String(text)) as Args, note))
  return {
    ...before,
    score_entries: before['score_entries']!.map((row) =>
      row['agent_id'] === agentId && row['role'] === 'assistant'
        ? parts(row, (part) =>
            part.kind === 'tool_call' && part.name === 'remember'
              ? { ...part, args: blanked(part.args as Args, note) }
              : part,
          )
        : row,
    ),
    tool_calls: before['tool_calls']!.map((row) =>
      runs.has(row['run_id']) && row['tool'] === 'remember'
        ? { ...row, preview: preview(row['preview']) }
        : row,
    ),
    messages: before['messages']!.map((row) =>
      messages.has(row['id'])
        ? parts(row, (part) =>
            part.kind === 'tool' && part.tool === 'remember'
              ? { ...part, args: preview(part.args) }
              : part,
          )
        : row,
    ),
  }
}

const NOTES = ['Ships on Fridays', 'Uses tabs', 'Ships on Fridays, mostly']
const text = fc.oneof(
  fc.constantFrom(...NOTES),
  fc.constantFrom(...NOTES).map((note) => ` ${note}\n`),
)
const call = fc.oneof(
  { weight: 4, arbitrary: fc.record({ name: fc.constant('remember'), text }) },
  // The same words elsewhere: another tool's call, and one that was refused.
  { weight: 1, arbitrary: fc.record({ name: fc.constant('forget'), text }) },
  { weight: 1, arbitrary: fc.record({ name: fc.constant('unknown'), text }) },
  { weight: 1, arbitrary: fc.record({ name: fc.constant('refused'), text }) },
)
const argsOf = ({ name, text: said }: { name: string; text: string }): [string, object] =>
  name === 'forget'
    ? ['forget', { note: 'Nowhere', text: said }]
    : name === 'refused'
      ? ['remember', { text: said, about: 'work', other: said }]
      : [name, { text: said, about: 'work' }]
const turn = fc.record({
  agent: fc.constantFrom('builder', 'reviewer'),
  says: fc.constantFrom('Noted.', ...NOTES),
  calls: fc.array(call, { minLength: 1, maxLength: 4 }),
})

test('a note the person deletes is blanked in the calls that wrote it, and nothing else changes', async () => {
  let changed = 0
  await fc.assert(
    fc.asyncProperty(fc.array(turn, { minLength: 1, maxLength: 4 }), async (turns) => {
      const world = copyOf()
      const { db } = world
      for (const { agent, says, calls } of turns) {
        const engine = memoryEngine(world, (request) =>
          // The results of this turn alone.
          request.messages.at(-1)!.role === 'tool'
            ? reply(says)
            : reply('One moment.', ...calls.map(argsOf)),
        )
        expect(await engine.turn(agent)).toMatchObject({ status: 'completed' })
        expect(engine.errors).toEqual([])
      }
      for (const note of await factsIn(world)) {
        const isIt = (fact: string) => fact === note
        const before = dump(db)
        const drafts = db.tx((sqlite) => blankNote(sqlite, 'builder', isIt))
        const after = dump(db)
        expect(after).toEqual(expected(before, 'builder', note))
        // Whoever has the chat open is told, once for each reply that showed it.
        const told = after['messages']!.filter((row, n) => row['parts'] !== before['messages']![n]!['parts']) // prettier-ignore
        expect(drafts.map(({ type, data }) => [type, 'messageId' in data && data.messageId])).toEqual(told.map((row) => ['message.updated', row['id']])) // prettier-ignore
        changed += told.length
        // A second time there is nothing left to do.
        expect(db.tx((sqlite) => blankNote(sqlite, 'builder', isIt))).toEqual([])
      }
    }),
    { numRuns: 15 },
  )
  expect(changed).toBeGreaterThan(5)
}, 60_000)

test('the model doesn’t get the text of a deleted note again in the chat it was written in', async () => {
  const world = copyOf()
  const engine = memoryEngine(world, (request) =>
    answersIn(request).length || engine.requests.length > 1
      ? reply('Done.')
      : reply('', ['remember', { text: 'Moves house in May', about: 'person' }]),
  )
  await engine.turn()
  world.db.tx((sqlite) => blankNote(sqlite, 'builder', (fact) => fact === 'Moves house in May'))
  await engine.turn()
  const next = JSON.stringify(engine.requests.at(-1)!.messages)
  expect(next).toContain(BLANK)
  expect(next).not.toContain('Moves house')
})
