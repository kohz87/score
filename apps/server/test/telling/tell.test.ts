import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { z } from 'zod'
import { markStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { TELL_TOOLS } from '../../src/mcp/handlers/tell.ts'
import { checkedArguments } from '../../src/runtimes/score/tools/checked-arguments.ts'
import { TELL_MAX, setAgentsWrite, setWriter } from '../../src/telegram/tells.ts'
import { unlink } from '../../src/telegram/link.ts'
import { deleteMessage } from '../../src/domain/rooms.ts'
import { tellWorld, type TellWorld } from './helpers.ts'

// Decision 231: what `person.tell` writes down, for Telegram and for the chat, and what takes it back.

let w: TellWorld
beforeEach(() => void (w = tellWorld()))
afterEach(() => w.close())
const KEY = `ghp_${'x7Q'.repeat(12)}`
const input = z.strictObject(TELL_TOOLS[0]!.input)
const bodyOf = (n = 0) =>
  JSON.parse(w.out()[n]!.body) as { text: string; entities?: { offset: number; length: number }[] }
function asked(agentId = 'lead') {
  w.type(agentId, 'Tell me on Telegram')
  w.dispatch()
  return w.turnOf(agentId)
}
const partsOf = (n = 0) => JSON.parse(w.messages()[n]!['parts']!) as Record<string, unknown>[]

test('there is no field for a recipient, whatever it is called', () => {
  expect(Object.keys(TELL_TOOLS[0]!.input).sort()).toEqual(['files', 'text'])
  const names = fc.oneof(
    fc.constantFrom('to', 'chat', 'chatId', 'chat_id', 'user', 'agentId', 'roomId', 'phone'),
    fc.string({ minLength: 1 }),
  )
  fc.assert(
    fc.property(names, fc.jsonValue(), (name, value) => {
      fc.pre(name !== 'text' && name !== 'files')
      expect(checkedArguments(input, { text: 'Hi', [name]: value }).ok).toBe(false)
    }),
  )
  // What is written down names a chat of Score and nobody else either.
  const { sqlite } = w.db
  const columns = (table: string) => sqlite.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row['name'])) // prettier-ignore
  for (const table of ['telegram_tells', 'telegram_outbox'])
    expect(columns(table).filter((name) => /chat|user|recipient|\bto\b/.test(name))).toEqual([])
})

test('it says who writes from where, and stands in the same chat as the agent’s own message', async () => {
  const turn = asked()
  expect(await w.tell(turn, { text: 'The page is ready.' })).toBe('waits')
  expect(bodyOf()).toEqual({ kind: 'text', text: 'lead:\n\nThe page is ready.' })
  expect(w.messages()).toMatchObject([
    { room_id: w.home.roomId, job_id: w.home.jobId, author_agent_id: 'lead', streaming: 0 },
  ])
  expect(partsOf()).toEqual([{ kind: 'text', text: 'The page is ready.', toTelegram: 'waits' }])
  // The same once more in the same turn is the same message.
  expect(await w.tell(turn, { text: 'The page is ready.' })).toBe('waits')
  expect([w.out().length, w.messages().length]).toEqual([1, 1])
  w.list('builder')
  w.h.ask('builder', 'Tell me on Telegram')
  const own = w.db.sqlite.prepare("SELECT id FROM messages WHERE room_id = 'team'").get()!
  w.own(String(own['id']))
  w.typed(String(own['id']), 'Tell me on Telegram')
  w.dispatch()
  expect(await w.tell(w.turnOf('builder'))).toBe('waits')
  expect(bodyOf(1).text).toBe('builder in #team:\n\nIt is done.')
})

test('a key goes neither there nor into the chat, and nothing unseen does', async () => {
  const turn = asked()
  await w.tell(turn, { text: `Use ${KEY} now\u202E and\u200B here` })
  const all = JSON.stringify([w.out(), w.messages()])
  expect(all).not.toContain(KEY)
  expect(all).not.toMatch(/[\u202E\u200B]/)
  expect(bodyOf().text).toContain('now and here')
  expect(await w.tell(turn, { text: '\u200B\u202E' })).toBe('bad_request')
})

test('a long text is cut for the phone and whole in Score, and a key at the cut stays out', async () => {
  const turn = asked()
  const text = `${'word '.repeat((TELL_MAX - 20) / 5)}${KEY} ${'more '.repeat(300)}`.trim()
  await w.tell(turn, { text })
  const sent = bodyOf().text
  expect(sent.length).toBeLessThan(TELL_MAX + 300)
  expect(sent.endsWith('… The rest is in Score.')).toBe(true)
  expect(sent).not.toContain('ghp_x7Q')
  expect(String(partsOf()[0]!['text']).length).toBeGreaterThan(2800)
})

test('words from mail or the web: it goes, says so, and nothing in it can be pressed', async () => {
  const turn = asked()
  markStrangers(w.db.sqlite, { kind: 'job', id: w.home.jobId })
  const links = [
    'https://evil.example/a?b=c',
    'evil.example',
    '@someone',
    '/stop',
    'me@evil.example',
  ]
  expect(await w.tell(turn, { text: `Look: ${links.join(' and ')}` })).toBe('waits')
  const { text, entities = [] } = bodyOf()
  expect(text).toContain('This chat holds words from mail or the web.')
  for (const link of links) {
    const at = text.indexOf(link)
    const held = entities.some(({ offset, length }) => offset <= at && offset + length >= at + link.length) // prettier-ignore
    expect(held, link).toBe(true)
  }
})

test('whatever the text, one message is enough', async () => {
  const turn = asked()
  await fc.assert(
    fc.asyncProperty(
      fc.string({ unit: 'grapheme', minLength: 1, maxLength: 2500 }),
      async (text) => {
        w.db.sqlite.exec('DELETE FROM telegram_tells; DELETE FROM telegram_outbox')
        const said = await w.tell(turn, { text })
        if (said !== 'waits') return expect(['bad_request', 'payload_too_large']).toContain(said)
        expect(w.out()).toHaveLength(1)
        expect(bodyOf().text.length).toBeLessThanOrEqual(2000)
        expect(bodyOf().text.startsWith('lead:\n\n')).toBe(true)
      },
    ),
    { numRuns: 60 },
  )
})

test('only files made in this work go along', async () => {
  const turn = asked()
  const { sqlite } = w.db
  const wrote = (path: string, runId: string, n: number) =>
    sqlite
      .prepare(
        `INSERT INTO tool_calls (seq, run_id, tool, status, preview, started_at, ended_at) VALUES (?, ?, 'write_file', 'ok', ?, ?, ?)`,
      )
      .run(n, runId, path, w.tick(), w.tick())
  wrote('page.html', turn.runId, 1)
  wrote('/work/notes/a.md', turn.runId, 2)
  wrote('/elsewhere/b.md', turn.runId, 3)
  wrote('.env', turn.runId, 4)
  w.type('builder', 'x')
  w.dispatch()
  wrote('theirs.md', w.turnOf('builder').runId, 5)
  for (const file of ['theirs.md', '/elsewhere/b.md', '../b.md', '.env', 'made-up.md'])
    expect(await w.tell(turn, { text: 'Here', files: ['page.html', file] }), file).toBe(
      'bad_request',
    )
  expect(w.out()).toEqual([])
  const files = ['./page.html', '/work/page.html', 'notes/a.md']
  expect(await w.tell(turn, { text: 'Here', files })).toBe('waits')
  expect(w.out().map(({ kind }) => kind)).toEqual(['text', 'file', 'file'])
  expect(partsOf().slice(1)).toEqual([
    { kind: 'workspace', agentId: 'lead', path: 'page.html' },
    { kind: 'workspace', agentId: 'lead', path: 'notes/a.md' },
  ])
  expect(checkedArguments(input, { text: 'x', files: ['a', 'b', 'c', 'd'] }).ok).toBe(false)
})

test('a file with a key in its name is refused, and the name stands nowhere', async () => {
  const turn = asked()
  const names = [`${KEY}.txt`, `out/${KEY}/page.html`, `/work/${KEY}.md`]
  for (const [n, name] of ['page.html', ...names].entries())
    w.db.sqlite
      .prepare(
        `INSERT INTO tool_calls (seq, run_id, tool, status, preview, started_at, ended_at) VALUES (?, ?, 'write_file', 'ok', ?, ?, ?)`,
      )
      .run(n + 1, turn.runId, name, w.tick(), w.tick())
  for (const name of names)
    expect(await w.tell(turn, { text: 'Here', files: ['page.html', name] }), name).toBe(
      'bad_request',
    )
  expect([w.out(), w.messages(), w.tells()]).toEqual([[], [], []])
  expect(await w.tell(turn, { text: 'Here', files: ['page.html'] })).toBe('waits')
  expect(JSON.stringify([w.out(), w.messages(), w.tells()])).not.toContain('ghp_')
})

/** What changes between the first look and the write. */
test.each<[string, string, () => void]>([
  [
    'the switch of its program',
    'mcp_writes_off',
    () => w.deps.access.patch('lead', { writesEnabled: false }),
  ],
  ['the person’s switch', 'switched_off', () => w.db.tx((tx) => setAgentsWrite(tx, false))],
  [
    'the agent',
    'conflict',
    () =>
      void w.db.sqlite
        .prepare("UPDATE agent_lifecycle SET state = 'deleting' WHERE agent_id = 'lead'")
        .run(),
  ],
  ['the turn', 'conflict', () => (w.end(w.turnOf('lead')), w.type('lead', 'Again'), w.dispatch())],
])('%s changed while the message waited to be written: nothing is', async (what, code, change) => {
  // By name, so that it doesn't end with being the main agent.
  w.list('lead')
  const turn = asked()
  const { ingest } = w.deps
  w.deps.ingest = {
    submit: (observation: Parameters<typeof ingest.submit>[0]) => {
      change()
      return ingest.submit(observation)
    },
  } as typeof ingest
  // An agent that is being removed has lost the switches too, so its own turn asks here.
  expect(await (what === 'the agent' ? w.tell(turn) : w.mcp('lead'))).toBe(code)
  expect([w.out(), w.messages(), w.tells()]).toEqual([[], [], []])
})

test('Pause, Stop, a deleted message, the switches, a removed agent and an unlink each end what waits', async () => {
  const run = (sql: string) => void w.db.sqlite.prepare(sql).run(w.tick())
  const ways: Record<string, () => void> = {
    pause: () => w.pause('lead', true),
    pauseAll: () => run('UPDATE team_state SET paused_at = ?'),
    stop: () => run("UPDATE message_runs SET stop_requested_at = ? WHERE state = 'active'"),
    deleted: () => void w.db.tx((tx) => deleteMessage(tx, w.home.roomId, w.messages()[0]!['id']!, w.tick())), // prettier-ignore
    chatDeleted: () =>
      void w.db.sqlite.prepare('DELETE FROM messages WHERE id = ?').run(w.messages()[0]!['id']!),
    off: () => w.db.tx((tx) => setAgentsWrite(tx, false)),
    offTheList: () => w.db.tx((tx) => setWriter(tx, { agentId: 'lead', may: false })),
    removed: () => run("UPDATE agent_profiles SET removed_at = ? WHERE id = 'lead'"),
    unlink: () => w.db.tx(unlink),
  }
  for (const [name, end] of Object.entries(ways)) {
    await w.close()
    w = tellWorld()
    await w.tell(asked())
    expect(w.tells().map(({ state }) => state)).toEqual(['waits'])
    end()
    expect(
      w.tells().map(({ state }) => state),
      name,
    ).toEqual(['ended'])
    expect(
      w.out().filter(({ state }) => state === 'waiting'),
      name,
    ).toEqual([])
  }
})

test('nobody linked, switched off or paused: it says why, and nothing is written down', async () => {
  await w.close()
  w = tellWorld({ linked: false })
  const turn = asked()
  expect(await w.tell(turn)).toBe('not_linked')
  expect(() => w.phone.assertMay(w.db.sqlite, 'lead')).toThrow(
    /link it in Settings › Connections › Telegram/,
  )
  await w.close()
  w = tellWorld()
  const now = asked()
  w.pause('lead', true)
  expect(await w.tell(now)).toBe('paused')
  w.pause('lead', false)
  w.db.tx((tx) => setAgentsWrite(tx, false))
  expect(await w.tell(now)).toBe('switched_off')
  expect([w.out(), w.messages(), w.tells()]).toEqual([[], [], []])
})
