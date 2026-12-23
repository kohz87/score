import type { StoredBoardChange } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { PERSON } from '../../src/domain/boards/apply.ts'
import { asked, card } from '../domain/boards/helpers.ts'
import { engineSuite } from './engine-helpers.ts'
import { ownWorld, permission, RUN, type OwnWorld } from './own-tools-helpers.ts'

engineSuite()

const content = (text: string) => (JSON.parse(text) as { content: unknown }).content
const pick = <T>(all: readonly T[], at: number): T => all[at % all.length]!

const TYPES = ['add', 'text', 'move', 'connect', 'disconnect', 'front', 'back', 'delete']
const ref = fc.oneof(
  { weight: 4, arbitrary: fc.nat({ max: 5 }) },
  { weight: 1, arbitrary: fc.constantFrom('a', 'you', 'lead', '__proto__') },
)
const wish = fc.record(
  {
    type: fc.constantFrom(...TYPES),
    ...{ card: ref, from: ref, to: ref },
    text: fc.string({ maxLength: 20 }),
    name: fc.constantFrom('a', 'b'),
    ...{ x: fc.nat({ max: 20_000 }), y: fc.nat({ max: 20_000 }) },
  },
  { requiredKeys: ['type'] },
)
const EXTRA = ['by', 'agentId', 'runId', 'author', 'owner', 'board', 'boardId', 'changeId', 'id']
const field = fc.record({
  field: fc.constantFrom(...EXTRA, '__proto__'),
  value: fc.constantFrom<unknown>('lead', 'you', 'sr_9', { kind: 'person', id: 'you' }),
  inside: fc.boolean(),
})
const extra = fc.oneof({ weight: 3, arbitrary: fc.constant(null) }, { weight: 2, arbitrary: field })
/** Only the fields that the kind has, most of the time: else hardly any would be a change. */
const FIELDS: Record<string, string[]> = {
  add: ['text', 'name'],
  text: ['card', 'text'],
  move: ['card', 'x', 'y'],
  ...{ connect: ['from', 'to'], disconnect: ['from', 'to'] },
  ...{ front: ['card'], back: ['card'], delete: ['card'] },
}

test('U2-3a: whatever an agent sends, what changes is on the named board, by that agent and in its run', async () => {
  const world = await ownWorld()
  let applied = 0
  try {
    world.access.patch('lead', { enabled: true, writesEnabled: true })
    const other = (await world.boards.make('Other board')).id
    await world.boards.change(
      ...([other, [asked({ type: 'add', item: card() })], PERSON, null] as const),
    )
    const untouched = world.boards.read(other)
    await fc.assert(
      fc.asyncProperty(
        fc.array(wish, { minLength: 1, maxLength: 8 }),
        extra,
        fc.constantFrom(true, true, true, false),
        fc.boolean(),
        async (wishes, added, neat, overMcp) => {
          const board = (await world.boards.make('Plan')).id
          const items = [card(), card(), card()]
          const own = items.map((item) => asked({ type: 'add', item }))
          await world.boards.change(board, own, PERSON, null)
          const ids = [...items.map(({ id }) => id), ...untouched.items.map(({ id }) => id)]
          const named = (value: unknown) => (typeof value === 'number' ? pick(ids, value) : value)
          const changes = wishes.map((one) =>
            Object.fromEntries(
              Object.entries(one)
                .filter(([field]) => !neat || field === 'type' || FIELDS[one.type]!.includes(field))
                .map(([field, value]) =>
                  ['card', 'from', 'to'].includes(field) ? [field, named(value)] : [field, value],
                ),
            ),
          )
          const args: Record<string, unknown> = { board, changes }
          if (added && !(added.field === 'board' && !added.inside))
            Object.defineProperty(added.inside ? changes[0]! : args, added.field, {
              ...{ value: added.value, enumerable: true },
            })
          await world[overMcp ? 'mcp' : 'own']('boards.read', { board })
          const answer = await world[overMcp ? 'mcp' : 'own']('boards.change', args)
          const made = world.boards.since(board, 3).changes
          applied += made.length
          for (const change of made) {
            expect(change.by).toMatchObject({ kind: 'agent', id: 'builder' })
            expect(change.runId).toBe(overMcp ? null : RUN)
          }
          if (answer.state === 'error') expect(made).toEqual([])
          if (added?.inside) expect(answer.state).toBe('error')
          expect(world.boards.read(other)).toEqual(untouched)
          expect(world.errors).toEqual([])
          await world.boards.remove(board)
          // The limit of a run isn't what this is about.
          world.db.sqlite.exec(
            'DELETE FROM board_changes WHERE board_id IN (SELECT id FROM boards WHERE deleted_at IS NOT NULL)',
          )
        },
      ),
      { numRuns: 120 },
    )
    expect(applied).toBeGreaterThan(60)
  } finally {
    await world.close()
  }
})

type Act =
  | { who: 'person'; do: 'text' | 'move' | 'delete' | 'add'; at: number }
  | { who: 'agent'; do: 'read' | 'text' | 'delete' | 'add'; at: number }
const act: fc.Arbitrary<Act> = fc.oneof(
  fc.record({
    who: fc.constant('person' as const),
    do: fc.constantFrom('text' as const, 'text' as const, 'move' as const, 'add' as const),
    at: fc.nat({ max: 9 }),
  }),
  fc.record({
    who: fc.constant('agent' as const),
    do: fc.constantFrom('read' as const, 'text' as const, 'text' as const, 'delete' as const),
    at: fc.nat({ max: 9 }),
  }),
)

/** The text that each change found on its card. */
function found(changes: readonly StoredBoardChange[]): Map<number, string> {
  const texts = new Map<string, string>()
  const before = new Map<number, string>()
  for (const { seq, change } of changes) {
    if (change.type === 'text' || change.type === 'delete') before.set(seq, texts.get(change.id)!)
    if (change.type === 'add') texts.set(change.item.id, change.item.text)
    if (change.type === 'text') texts.set(change.id, change.text)
  }
  return before
}

async function story(world: OwnWorld, replies: Act[][], overMcp: boolean) {
  const { boards, runner } = world
  const board = (await boards.make('Plan')).id
  const ids: string[] = []
  const personDoes = async (change: Parameters<typeof asked>[0]) =>
    (await boards.change(board, [asked(change)], PERSON, null)).results[0]!
  // Every text is written once, so a text says which writing of it was read.
  let mark = 0
  const add = async () => {
    const item = card({ text: `t${++mark}` })
    ids.push(item.id)
    await personDoes({ type: 'add', item })
  }
  await add()
  await add()
  /** What the model has before it, from the answers alone: those of the replies before this one. */
  const knows = new Map<string, string>()
  const counts = { applied: 0, kept: 0 }
  let call = 0
  for (const [reply, acts] of replies.entries()) {
    const learned: [string, string][] = []
    // Over MCP each call is a reply of its own: a client says nothing about its model's replies.
    const learn = (id: string, text: string) =>
      overMcp ? knows.set(id, text) : learned.push([id, text])
    for (const one of acts) {
      const id = pick(ids, one.at)
      const text = `t${++mark}`
      const item = boards.read(board).items.find((each) => each.id === id)
      if (one.who === 'person') {
        if (one.do === 'add') await add()
        else if (item && one.do === 'move') await personDoes({ type: 'move', id, x: one.at, y: 7 })
        else if (item) await personDoes({ type: 'text', id, text, baseRev: item.textRev })
        continue
      }
      const name = one.do === 'read' ? 'boards.read' : 'boards.change'
      const change = { type: one.do, card: id, ...(one.do === 'text' ? { text } : {}) }
      const args = one.do === 'read' ? { board } : { board, changes: [change] }
      const requestId = `${RUN}:${reply}:${++call}`
      const answer = overMcp
        ? await world.mcp(name, args)
        : await runner.run(permission(name, args, { requestId }), new AbortController().signal)
      expect(answer.state, answer.text).toBe('ok')
      const said = (overMcp ? JSON.parse(answer.text) : content(answer.text)) as {
        cards?: string[]
        results?: string[]
      }
      for (const line of said.cards ?? []) {
        const [, seen, words] = /^(\S+) .*: (t\d+)$/.exec(line)!
        learn(seen!, words!)
      }
      const [result] = said.results ?? []
      if (result === undefined) continue
      const { changes, seq } = boards.since(board, 0)
      const last = changes.at(-1)!
      if (result.startsWith('Not done')) {
        counts.kept += 1
        // Nothing of anybody else's was touched, and it is told the text it didn't know.
        if (item) expect(boards.read(board).items.find((each) => each.id === id)).toEqual(item)
        const shown = /It now reads: (t\d+)$/.exec(result)
        if (shown) learn(id, shown[1]!)
        continue
      }
      counts.applied += 1
      expect(last).toMatchObject({ seq, by: { id: 'builder' }, change: { type: one.do, id } })
      expect(found(changes).get(seq)).toBe(knows.get(id))
      if (one.do === 'text') {
        knows.set(id, text)
        // A reading of the same reply came before its own words.
        for (const [at, [seen]] of [...learned.entries()].reverse())
          if (seen === id) learned.splice(at, 1)
      }
    }
    for (const [id, text] of learned) knows.set(id, text)
  }
  return counts
}

test('U2-3c: an agent replaces or deletes only a text that stood in an earlier answer to it', async () => {
  const total = { applied: 0, kept: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.array(act, { minLength: 1, maxLength: 4 }), { minLength: 3, maxLength: 12 }),
      fc.boolean(),
      async (replies, overMcp) => {
        const world = await ownWorld()
        try {
          const { applied, kept } = await story(world, replies, overMcp)
          total.applied += applied
          total.kept += kept
        } finally {
          await world.close()
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(total.applied).toBeGreaterThan(30)
  expect(total.kept).toBeGreaterThan(30)
})
