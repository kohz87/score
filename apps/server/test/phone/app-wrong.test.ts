import { AppReportSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { failed } from '../../src/domain/looking/facts.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { lineFrom, wrongSince } from '../../src/phone/api/report-view.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { insertRow } from '../db-helpers.ts'
import { taskWorld, type TaskWorld } from '../score/tasks-at-work-helpers.ts'

// "Went wrong" on a phone (decision 235): the same list that the morning's brief has, with the reason, and a way only to what this
// phone may see.

const at = (w: TaskWorld) => w.tick().slice(0, 10)
function fail(w: TaskWorld, title: string, text: string): string {
  const { id } = w.create({ title, assignee: 'builder' })
  w.db.tx((sqlite) => {
    // At work, without the turn that does it.
    sqlite.prepare("UPDATE score_tasks SET status = 'running', wanted = 1, job_id = 'j', message_id = 'm' WHERE id = ?").run(id) // prettier-ignore
    moveTask(sqlite, id, 'fail', w.tick(), { text, need: 'failed' })
  })
  return id
}
/** A repeating job that failed in this chat. */
function job(w: TaskWorld, id: string, roomId: string, times = 1) {
  const now = w.tick()
  w.db.sqlite.exec('PRAGMA foreign_keys = OFF')
  insertRow(w.db.sqlite, 'score_repeating', {
    ...{ id, agent_id: 'builder', title: `Job ${id}`, prompt: 'p', schedule: '0 9 * * *' },
    ...{
      timezone: 'UTC',
      room_id: roomId,
      enabled: 0,
      anchor_at: now,
      created_at: now,
      updated_at: now,
    },
  })
  for (let n = 0; n < times; n++)
    insertRow(w.db.sqlite, 'score_fires', {
      ...{ repeating_id: id, due_at: w.tick(), outcome: 'failed', job_id: `job-${n}` },
      ...{ reason: `Reason ${n}`, noted_at: w.tick() },
    })
}

test('each leads to its task or chat, or is only its line', () => {
  const w = taskWorld()
  const { sqlite } = w.db
  const day = at(w)
  const task = fail(w, 'Icons for the queue page', 'Stopped at the time limit\nand more of it')
  job(w, 'rj_open', 'other', 3)
  job(w, 'rj_hidden', 'board:drawing')
  job(w, 'rj_gone', 'a-chat-that-is-gone')
  const { items, more } = wrongSince(sqlite, day, 'UTC')
  expect(more).toBe(0)
  const by = Object.fromEntries(items.map((one) => [one.id, one]))
  expect(by[task]).toMatchObject({ taskId: task, chatId: null, why: 'Stopped at the time limit', agentId: 'builder', count: 1 }) // prettier-ignore
  expect(by['fire:rj_open']).toMatchObject({ taskId: null, chatId: 'other', topicId: 'job-2', count: 3, why: 'Reason 2' }) // prettier-ignore
  for (const id of ['fire:rj_hidden', 'fire:rj_gone'])
    expect(by[id]).toMatchObject({ taskId: null, chatId: null, topicId: null, why: 'Reason 0' })
  // The newest first, and the same ones as in the brief.
  expect(items.map((one) => one.at)).toEqual(
    items
      .map((one) => one.at)
      .sort()
      .reverse(),
  )
  const brief = failed(sqlite, '2000-01-01T00:00:00.000Z').map(({ id }) => id)
  expect(items.map(({ id }) => id).sort()).toEqual(brief.sort())
  // Put right: it isn't wrong any more.
  w.db.tx((tx) => moveTask(tx, task, 'complete', w.tick()))
  expect(wrongSince(sqlite, day, 'UTC').items.some(({ id }) => id === task)).toBe(false)
})

test('ten at most, and how many more there are on the web', () => {
  const w = taskWorld()
  const day = at(w)
  for (let n = 0; n < 13; n++) fail(w, `Task ${n}`, 'It broke')
  const { items, more } = wrongSince(w.db.sqlite, day, 'UTC')
  expect([items.length, more]).toEqual([10, 3])
  expect(items[0]!.title).toBe('Task 12')
})

test('a reason is one short line, and no key is in it', () => {
  registerKnownSecret('made-up-secret-value-123')
  expect(lineFrom('It said made-up-secret-value-123 no')).not.toContain('made-up-secret')
  const line = AppReportSchema.shape.wrong.shape.items.element.shape.title
  for (const text of ['a'.repeat(5000), 'one\rtwo\r\nthree', '😀'.repeat(400), ' ', '\n\nx'])
    expect(line.safeParse(lineFrom(text)).success, text.slice(0, 20)).toBe(true)
})

test('NEW A7-13: a reason names no address and no file of the computer', () => {
  for (const [text, said] of [
    ['connect ECONNREFUSED 192.168.1.20:11434', 'connect ECONNREFUSED an address'],
    ['POST http://10.0.0.5:11434/v1/chat failed.', 'POST an address failed.'],
    ['getaddrinfo ENOTFOUND nas', 'getaddrinfo ENOTFOUND an address'],
    ['fetch failed: nas:11434, [fe80::1]:80', 'fetch failed: an address, an address'],
    [
      "ENOENT: no such file, open '/home/someone/My clients/plan.docx'",
      'ENOENT: no such file, open a file',
    ],
    ['ENOENT /home/someone/My clients/secret plan.docx', 'ENOENT a file'],
    ['Error at (/tmp/x/y.ts:1:2)', 'Error at (a file)'],
    ['No "My clients/plan.docx" here', 'No a file here'],
    [String.raw`C:\Users\some one\plan.docx is missing`, 'a file is missing'],
    [String.raw`\\nas\share\x is gone`, 'a file is gone'],
  ] as const)
    // prettier-ignore
    expect(lineFrom(text)).toBe(said)
  // What only looks a little like it stays.
  for (const text of [
    'Read and/or write 24/7 at 12:30, 12:30:15 (1/2).',
    'HTTP 404: Not found. status:500',
    'It costs $5/month w/o tax. Use /help',
    'Since 2026-12-27T08:15 and 2026-12-27T08:15:30.123Z',
    'std::string of v1.2/v1.3',
  ])
    expect(lineFrom(text)).toBe(text)
})

test('NEW A7-13: wherever they stand in a reason, nothing of an address or a path is left', () => {
  const byte = fc.integer({ min: 0, max: 255 })
  const port = fc.option(fc.integer({ min: 10, max: 65535 }), { nil: null })
  const withPort = (host: string, n: number | null) => (n === null ? host : `${host}:${n}`)
  // Each piece begins with "zq", which no other word here has.
  const name = fc.stringMatching(/^zq[a-z0-9]{1,8}$/)
  const ip = fc.tuple(byte, byte, byte, byte).map((all) => all.join('.'))
  const ip6 = fc
    .array(fc.integer({ min: 0x1000, max: 0xffff }), { minLength: 1, maxLength: 6 })
    .map((all) => `fd00::${all.map((n) => n.toString(16)).join(':')}`)
  const folder = fc.oneof(
    name,
    fc.tuple(name, name).map((two) => two.join(' ')),
  )
  const root = fc.constantFrom('/home/', '/', '~/', './', '../', '$HOME/', 'C:\\', 'D:/', '\\\\')
  const path = fc
    .tuple(root, fc.array(folder, { minLength: 1, maxLength: 4 }), name, fc.constantFrom('docx', 'ts', 'md', 'sqlite'))
    .map(([start, folders, last, ending]) => {
      const mark = start.endsWith('\\') ? '\\' : '/'
      return `${start}${[...folders, last].join(mark)}.${ending}`
    }) // prettier-ignore
  const host = fc.oneof(
    fc.tuple(name, fc.integer({ min: 10, max: 65535 })).map(([one, n]) => withPort(one, n)),
    fc.tuple(name, fc.constantFrom('local', 'lan', 'internal', 'ts.net'), port).map(([one, end, n]) => withPort(`${one}.${end}`, n)),
    fc.tuple(fc.constantFrom('http', 'https', 'ws', 'postgres'), name, port, name).map(([way, one, n, at]) => `${way}://${withPort(one, n)}/${at}`),
  ) // prettier-ignore
  const place = fc.oneof(
    fc.tuple(ip, port).map(([one, n]) => withPort(one, n)),
    ip6,
    host,
    path,
  )
  const word = fc.constantFrom(
    'It',
    'failed',
    'while',
    'and/or',
    'at',
    '12:30',
    '(again)',
    'twice.',
  )
  const around = fc.constantFrom(['', ''], ['(', ')'], ["'", "'"], ['"', '"'], ['', '.'], ['', ':'])
  fc.assert(
    fc.property(fc.array(word), place, around, fc.array(word), (before, one, [open, close], after) => {
      const said = lineFrom([...before, open + one + close, ...after].join(' '))
      expect(said).toMatch(/an address|a file/)
      expect(said).not.toMatch(/zq|fd00|\d+\.\d+\.\d+/)
      expect(said.startsWith(before.join(' '))).toBe(true)
    }),
    { numRuns: 2000 },
  ) // prettier-ignore
  // And it is quick, whatever is in it.
  fc.assert(
    fc.property(fc.array(fc.constantFrom('/', 'a', ' ', '.', ':', "'", '\\', '1', '$', '[', '~'), { minLength: 1500, maxLength: 3000 }), (signs) => {
      const from = performance.now()
      lineFrom(signs.join(''))
      expect(performance.now() - from).toBeLessThan(500)
    }),
    { numRuns: 100 },
  ) // prettier-ignore
})
