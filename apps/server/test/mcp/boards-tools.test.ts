import { randomUUID } from 'node:crypto'
import { BoardSchema, type BoardNewItem } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { PERSON } from '../../src/domain/boards/apply.ts'
import { asked, card } from '../domain/boards/helpers.ts'
import { AT, engineSuite } from '../score/engine-helpers.ts'
import { openTurn, ownWorld, permission, RUN, type OwnWorld } from '../score/own-tools-helpers.ts'

// Agents read boards and draw on them (RT.U2-3), by both ways in.

engineSuite()
let world: OwnWorld
let board: string
beforeEach(async () => {
  world = await ownWorld()
  board = (await world.boards.make('Release 2.4 plan')).id
})
afterEach(() => world.close())

type Way = 'own' | 'mcp'
const WAYS: Way[] = ['own', 'mcp']
interface Answer {
  seq: number
  results: string[]
}
/** What the model gets, without whose words they are. */
function given<T>({ state, text }: { state: string; text: string }): T {
  expect(state, text).toBe('ok')
  const answer = JSON.parse(text) as { content?: unknown }
  return (answer.content ?? answer) as T
}
const draw = (way: Way, ...changes: object[]) => world[way]('boards.change', { board, changes })
const drawn = async (way: Way, ...changes: object[]) =>
  given<Answer>(await draw(way, ...changes)).results
const read = async (way: Way) =>
  given<{ cards: string[]; connections: string[] }>(await world[way]('boards.read', { board }))
const person = async (...changes: Parameters<typeof asked>[0][]) =>
  world.boards.change(
    board,
    changes.map((change) => asked(change)),
    PERSON,
    null,
  )
const put = async (over: Partial<BoardNewItem> = {}) => {
  const item = card(over)
  await person({ type: 'add', item })
  return item
}
const now = () => BoardSchema.parse(world.boards.read(board))
const textOf = (id: string) => now().items.find((item) => item.id === id)?.text
const history = () => world.boards.since(board, 0).changes

test('an agent draws three connected cards while a person works on the same board', async () => {
  const mine = await put({ text: 'Draft notes' })
  const [, results] = await Promise.all([
    person({ type: 'move', id: mine.id, x: 400, y: 300 }),
    drawn(
      'own',
      { type: 'add', name: 'a', text: 'Watch errors for a day' },
      { type: 'add', name: 'b', text: 'Write a short retro' },
      { type: 'add', name: 'c', text: 'Plan 2.5', kind: 'box', colour: 'pink' },
      { type: 'connect', from: mine.id, to: 'a' },
      { type: 'connect', from: 'a', to: 'b' },
      { type: 'connect', from: 'b', to: 'c' },
    ),
    person({ type: 'text', id: mine.id, text: 'Final notes', baseRev: 1 }),
  ])
  expect(results.slice(3)).toEqual(['Connected.', 'Connected.', 'Connected.'])
  const { items, links } = now()
  const [a, b, c] = ['Watch errors for a day', 'Write a short retro', 'Plan 2.5'].map((text) =>
    items.find((item) => item.text === text)!,
  )
  // Its own names are gone; the ids are in the answer.
  expect(results[0]).toBe(`Added a as ${a!.id} at ${a!.x},${a!.y}.`)
  expect(links.map(({ from, to }) => [from, to])).toEqual(
    expect.arrayContaining([
      [mine.id, a!.id],
      [a!.id, b!.id],
      [b!.id, c!.id],
    ]),
  )
  // The person's card is where they put it and says what they wrote; each new one stands right of the one before.
  expect(items.find(({ id }) => id === mine.id)).toMatchObject({ x: 400, text: 'Final notes' })
  expect(a!.x).toBe(400 + 180 + 60)
  expect(b!.x).toBe(a!.x + 240)
  expect(c).toMatchObject({ kind: 'box', colour: '#f9b4c6', x: b!.x + 240 })
  for (const change of history().filter(({ by }) => by.kind === 'agent'))
    expect(change).toMatchObject({ by: { id: 'builder' }, runId: RUN })
})

test('U2-3b: the two switches decide, for each tool and by both ways, and a refusal changes nothing', async () => {
  await put({ text: 'Draft notes' })
  const plain = (text: string) =>
    text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id').replace(/"seq":\d+|at \d+,\d+/g, '')
  const calls = [
    ['boards.list', {}],
    ['boards.read', { board }],
    ['boards.change', { board, changes: [{ type: 'add', text: 'x' }] }],
  ] as const
  for (const enabled of [true, false])
    for (const writesEnabled of [true, false])
      for (const [name, args] of calls) {
        world.access.patch('builder', { enabled, writesEnabled })
        const answers: string[] = []
        for (const way of WAYS) {
          const before = now()
          const answer = await world[way](name, args)
          const allowed = enabled && (writesEnabled || name !== 'boards.change')
          expect(answer.state, `${way} ${name} ${enabled} ${writesEnabled}`).toBe(
            allowed ? 'ok' : 'error',
          )
          if (!allowed) {
            expect(answer.text).toMatch(enabled ? /^mcp_writes_off: / : /^mcp_off: /)
            expect(now()).toEqual(before)
          }
          // A card drawn by the first way would be in what the second one reads.
          if (allowed && name === 'boards.change')
            await person({ type: 'delete', id: now().items.find(({ text }) => text === 'x')!.id })
          answers.push(allowed ? plain(JSON.stringify(given(answer))) : answer.text)
        }
        expect(answers[0]).toBe(answers[1])
      }
})

test.each([
  ['writing', () => world.db.sqlite.exec('UPDATE mcp_access SET writes_enabled = 0')],
  ['access', () => world.db.sqlite.exec('UPDATE mcp_access SET enabled = 0')],
  [
    'the agent',
    () =>
      world.db.sqlite
        .prepare('UPDATE agent_profiles SET removed_at = ? WHERE id = ?')
        .run(AT, 'builder'),
  ],
  ['the run', () => world.db.sqlite.exec("UPDATE runs SET status = 'cancelled'")],
])('nothing is drawn when %s ends while the call waits for its turn', async (_, end) => {
  const real = world.boards.draw
  vi.spyOn(world.boards, 'draw').mockImplementation((id, by, prepare) =>
    real(id, by, (sqlite) => {
      end()
      return prepare(sqlite)
    }),
  )
  expect((await draw('own', { type: 'add', text: 'x' })).state).toBe('error')
  expect(now()).toMatchObject({ seq: 0, items: [] })
  expect(world.errors).toEqual([])
})

test('turned off between two calls, writing is refused at the next one', async () => {
  for (const way of WAYS) {
    world.access.patch('builder', { writesEnabled: true })
    expect((await draw(way, { type: 'add', text: way })).state).toBe('ok')
    world.access.patch('builder', { writesEnabled: false })
    expect((await draw(way, { type: 'add', text: 'late' })).text).toMatch(/^mcp_writes_off/)
  }
  expect(now().items).toHaveLength(2)
})

test('a text that was not read is not replaced, and a conflict brings the text as it is now', async () => {
  for (const way of WAYS) {
    const { id } = await put({ text: 'first' })
    const retype = (text: string) => drawn(way, { type: 'text', card: id, text })
    const unread = 'Not done: you haven’t read this text. Read the board first, then ask again.'
    expect(await retype('blind')).toEqual([unread])
    expect(await drawn(way, { type: 'delete', card: id })).toEqual([unread])
    await read(way)
    const baseRev = now().items.find((item) => item.id === id)!.textRev
    await person({ type: 'text', id, text: 'second', baseRev })
    const conflict = 'Not done: the person set this text after you read it. It now reads: second'
    expect(await retype('late')).toEqual([conflict])
    expect(textOf(id)).toBe('second')
    // Now it has seen it. Its own words it knows without reading.
    expect(await retype('third')).toEqual(['Text changed.'])
    expect(await retype('fourth')).toEqual(['Text changed.'])
    const { textRev } = now().items.find((item) => item.id === id)!
    await person({ type: 'text', id, text: 'fifth', baseRev: textRev })
    expect((await drawn(way, { type: 'delete', card: id }))[0]).toContain('It now reads: fifth')
    expect(await drawn(way, { type: 'delete', card: id })).toEqual([
      'Deleted, with its connections.',
    ])
  }
})

test('a call that was written beside the reading, in one reply, counts as not having read', async () => {
  const { id } = await put({ text: 'first' })
  const signal = new AbortController().signal
  const inReply = (reply: number, call: number, name: string, args: object) =>
    world.runner.run(
      permission(name, { board, ...args }, { requestId: `${RUN}:r${reply}:${call}` }),
      signal,
    )
  const change = { changes: [{ type: 'text', card: id, text: 'blind' }] }
  await inReply(1, 1, 'boards.read', {})
  expect((await inReply(1, 2, 'boards.change', change)).text).toContain('Read the board first')
  // It has read `first`; the newer reading in the same reply doesn't count for `second`.
  await person({ type: 'text', id, text: 'second', baseRev: 1 })
  await inReply(2, 1, 'boards.read', {})
  expect((await inReply(2, 2, 'boards.change', change)).text).toContain('It now reads: second')
  expect((await inReply(2, 3, 'boards.change', change)).text).toContain('It now reads: second')
  expect(textOf(id)).toBe('second')
  expect((await inReply(3, 1, 'boards.change', change)).text).toContain('Text changed.')
})

test('another run of the agent has read nothing', async () => {
  const { id } = await put()
  await read('own')
  world.db.sqlite.exec("UPDATE runs SET status = 'completed'")
  openTurn(world.db, 'sr_2')
  const call = permission(
    'boards.change',
    { board, changes: [{ type: 'text', card: id, text: 'x' }] },
    { runId: 'sr_2', requestId: 'sr_2:1:1' },
  )
  const answer = await world.runner.run(call, new AbortController().signal)
  expect(given<Answer>(answer).results[0]).toContain('Read the board first')
})

test('a key on a board is not shown, and a text that holds one is not replaced; nor does one get in', async () => {
  const key = `ghp_${'a1B2'.repeat(9)}`
  const { id } = await put({ text: `use ${key} here` })
  for (const way of WAYS) {
    const line = (await read(way)).cards.find((card) => card.startsWith(id))
    expect(line).toMatch(/: use \[redacted\] here$/)
    expect((await drawn(way, { type: 'text', card: id, text: 'x' }))[0]).toContain('there is a key')
    const [said] = await drawn(way, { type: 'add', text: `mine: ${key}` })
    expect(said).toContain('A key was taken out of the text.')
  }
  expect(textOf(id)).toContain(key)
  expect(now().items.filter(({ text }) => text === 'mine: [redacted]')).toHaveLength(2)
})

test('a long board is cut at 60 KB, whole lines only, and what was left out counts as not read', async () => {
  const items = Array.from({ length: 100 }, (_, n) =>
    card({ x: 0, y: n * 100, text: 'é"'.repeat(500) }),
  )
  for (const start of [0, 50])
    await person(...items.slice(start, start + 50).map((item) => ({ type: 'add' as const, item })))
  const link = { type: 'connect' as const, id: randomUUID(), from: items[0]!.id, to: items[1]!.id }
  await person(link)
  const answers = []
  for (const way of WAYS) {
    const answer = await world[way]('boards.read', { board })
    expect(Buffer.byteLength(answer.text)).toBeLessThan(60 * 1024 + 200)
    expect(answer.text).not.toContain('bytes left out')
    const { cards, connections } = await read(way)
    answers.push(cards)
    const left = 100 - (cards.length - 1)
    expect(left).toBeGreaterThan(50)
    expect(cards.at(-1)).toBe(`… ${left} more items`)
    expect(connections).toEqual([`${items[0]!.id} -> ${items[1]!.id}`])
    const [first, last] = await drawn(
      way,
      { type: 'text', card: items[0]!.id, text: 'é"'.repeat(500) },
      { type: 'text', card: items[99]!.id, text: 'x' },
    )
    expect(first).toBe('Text changed.')
    expect(last).toContain('Read the board first')
  }
  expect(answers[0]).toHaveLength(answers[1]!.length)
})

test('texts of many conflicts stay within the answer, and those left out count as not read', async () => {
  const items = Array.from({ length: 40 }, () => card({ text: 'short' }))
  await person(...items.map((item) => ({ type: 'add' as const, item })))
  await read('own')
  await person(
    ...items.map(({ id }, n) => ({
      ...{ type: 'text' as const, id, text: 'é'.repeat(1900), baseRev: n + 1 },
    })),
  )
  const retype = items.map(({ id }) => ({ type: 'text', card: id, text: 'mine' }))
  const first = await drawn('own', ...retype)
  const shown = first.filter((said) => said.includes('It now reads'))
  expect(shown.length).toBeGreaterThan(3)
  expect(shown.length).toBeLessThan(40)
  const second = await drawn('own', ...retype)
  expect(second.filter((said) => said === 'Text changed.')).toHaveLength(shown.length)
})

test('a run may make 300 changes, over all its calls; one more changes nothing', async () => {
  const fifty = Array.from({ length: 50 }, (_, n) => ({ type: 'add', text: `${n}` }))
  for (const way of WAYS) {
    board = (await world.boards.make(way)).id
    for (let call = 0; call < 5; call += 1) await drawn(way, ...fifty)
    await drawn(way, ...fifty.slice(1))
    const over = await draw(way, ...fifty.slice(0, 2))
    expect(over.state).toBe('error')
    expect(over.text).toMatch(/^rate_limited: .* and 1 are left\. Nothing was changed\.$/)
    expect(now().items).toHaveLength(299)
    // What doesn't reach the board doesn't count.
    await drawn(way, { type: 'add', text: 'last' }, { type: 'move', card: 'nobody', x: 1, y: 1 })
    expect((await draw(way, { type: 'add', text: 'x' })).text).toContain('0 are left')
  }
})

test('an MCP client draws for the open turn of its agent, and for no run when that isn’t clear', async () => {
  const { db, turn } = world
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  const active = (id: string, runId: string) => {
    openTurn(db, runId)
    db.sqlite
      .prepare(
        `INSERT INTO message_runs (turn_id, message_id, parent_message_id, room_id, job_id, agent_id, chain_id, hop, state, run_id, created_at, input, agents)
         VALUES (?, ?, 'm1', ?, ?, 'builder', 'm1', 0, 'active', ?, ?, '', '[]')`,
      )
      .run(id, id, turn.roomId, turn.jobId, runId, AT)
  }
  await drawn('mcp', { type: 'add', text: 'no turn' })
  active('t1', 'run-a')
  await drawn('mcp', { type: 'add', text: 'one turn' })
  active('t2', 'run-b')
  await drawn('mcp', { type: 'add', text: 'two turns' })
  expect(history().map(({ runId }) => runId)).toEqual([null, 'run-a', null])
  for (const { by } of history()) expect(by).toMatchObject({ kind: 'agent', id: 'builder' })
})

test('each change gets its own answer in words, and a wrong one stops none of the others', async () => {
  const { id } = await put()
  const gone = await put()
  await person({ type: 'delete', id: gone.id })
  const results = await drawn(
    'own',
    { type: 'connect', from: 'a', to: 'b' },
    { type: 'add', name: 'a', text: 'one' },
    { type: 'add', name: 'b', text: 'two', x: 500 },
    { type: 'add', name: 'a', text: 'three' },
    { type: 'connect', from: 'a', to: 'a' },
    { type: 'connect', from: id, to: 'a' },
    { type: 'connect', from: 'a', to: gone.id },
    { type: 'disconnect', from: 'a', to: id },
    { type: 'disconnect', from: id, to: 'a' },
    { type: 'move', card: 'a', x: 700, y: 20 },
    { type: 'text', card: 'a', text: 'other' },
    { type: 'move', card: gone.id, x: 1, y: 1 },
    { type: 'front', card: id },
    { type: 'back', card: 'nobody' },
    { type: 'move', card: id, x: 1, y: 1, text: 'and this' },
  )
  const no = (words: string) => expect.stringMatching(new RegExp(`^Not done: .*${words}`)) as string
  expect(results).toEqual([
    no('use the id of a card'),
    expect.stringMatching(/^Added a as /),
    no('`x` with `y`'),
    no('has this name'),
    no('to itself'),
    'Connected.',
    no('one of the two cards'),
    no('no connection from the one'),
    'Disconnected.',
    'Moved.',
    no('with the `add`'),
    no('isn’t on the board'),
    'Put to the front.',
    no('use the id of a card'),
    no('`move` takes `card`, `x` and `y`, and nothing else'),
  ])
  expect(now().items).toHaveLength(2)
  expect(now().links).toEqual([])
})

test('a board that isn’t there is said so, and cards in a ring find a place', async () => {
  for (const way of WAYS) {
    const missing = await world[way]('boards.change', {
      ...{ board: 'nowhere', changes: [{ type: 'add', text: 'x' }] },
    })
    expect(missing).toEqual({ state: 'error', text: 'not_found: Couldn’t find that board.' })
  }
  const ring = [
    ...['a', 'b', 'c'].map((name) => ({ type: 'add', name, text: name })),
    ...['ab', 'bc', 'ca'].map((pair) => ({ type: 'connect', from: pair[0], to: pair[1] })),
  ]
  await drawn('own', ...ring)
  expect(new Set(now().items.map(({ x, y }) => `${x},${y}`)).size).toBe(3)
  expect(now().links).toHaveLength(3)
})
