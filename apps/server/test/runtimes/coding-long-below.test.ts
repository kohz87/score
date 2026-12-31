import type { Message } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { messageFromRow, storeMessage } from '../../src/domain/rooms.ts'
import { subagentRowsOf } from '../../src/domain/subagent-rows.ts'
import { readWork } from '../../src/runtimes/coding/long-work/work-store.ts'
import { allEnded, begin, nothingLeft, reboot, stop, until } from './coding-long-helpers.ts'
import {
  beforeEachHarness,
  db,
  ingest,
  request,
  roomId,
  runs,
  say,
} from './coding-units-runtime-helpers.ts'

// What an agent writes after it read a message stands below that message (docs/bugs/v2.md, NEW RB-1), with the real runtime, supervisor and
// socket and a made-up Claude Code.

beforeEach(beforeEachHarness)
afterEach(nothingLeft)

const chat = (): Message[] =>
  db.sqlite
    .prepare(
      'SELECT * FROM messages WHERE room_id = ? AND deleted_at IS NULL ORDER BY created_at, id',
    )
    .all(roomId)
    .map(messageFromRow)
/** The chat from top to bottom: whose message it is, its steps, then its words. */
const read = () =>
  chat().map(({ author, parts }) => [
    author.kind === 'you' ? 'you' : 'agent',
    ...parts.flatMap((part) =>
      part.kind === 'tool'
        ? [`${part.args} (${part.status})`]
        : part.kind === 'text' || part.kind === 'notice'
          ? [part.text.replace('@coder ', '')]
          : [],
    ),
  ])
const agents = () => chat().filter(({ author }) => author.kind === 'agent')
const has = (words: string) => until(() => expect(JSON.stringify(read())).toContain(words))
const ONE = ['agent', 'pnpm test import (ok)', 'I start with the tests of the import.']
const TWO = ['agent', 'pnpm build (ok)', 'About “is the date in?”: yes, that is in.']

async function firstQuestion(name = 'below') {
  await begin()
  await say(`@coder [long:${name}]`)
  await has('I start with')
  await say('@coder is the date in?')
  await has('yes, that is in.')
}
const otherAgent = (text: string) =>
  ingest.submit({
    ...{ source: 'rooms', identity: 'other' },
    apply: ({ sqlite, now }) =>
      storeMessage(
        sqlite,
        {
          ...{ id: 'other', roomId, author: { kind: 'agent', agentId: 'reviewer' }, to: [] },
          ...{ parts: [{ kind: 'text', text }], refs: [], streaming: false, createdAt: now },
          jobId: chat()[0]!.jobId,
        },
        now,
      ),
  })
async function twoMore() {
  await say('@coder when is it ready?')
  await say('@coder and the docs?')
  await allEnded()
}

test('each answer stands below its question; two that are read together get one below the last', async () => {
  await firstQuestion()
  // While it works: the one above is finished, the newest is being written, and the turn is one.
  expect(agents().map((one) => [one.streaming, one.goesOn === true])).toEqual([[false, true], [true, false]]) // prettier-ignore
  const turn = db.sqlite.prepare("SELECT * FROM message_runs WHERE state = 'active'").get()!
  expect(turn['message_id']).toBe(agents()[1]!.id)
  db.sqlite.prepare("UPDATE rooms SET routing = 'exchanges'").run()
  await otherAgent('I looked at the docs.')
  await twoMore()
  expect(read()).toEqual([
    ['you', '[long:below]'],
    ONE,
    ['you', 'is the date in?'],
    TWO,
    ['agent', 'I looked at the docs.'],
    ['you', 'when is it ready?'],
    ['you', 'and the docs?'],
    ['agent', 'To “when is it ready?” and “and the docs?”: after the build.'],
  ])
  expect(runs().map((run) => run.status)).toEqual(['completed'])
  const own = agents().filter(({ author }) => author.kind === 'agent' && author.agentId === 'coder')
  expect(own.map((one) => [one.streaming, one.goesOn === true, one.retryable, one.speed != null])).toEqual([
    [false, true, false, false],
    [false, true, false, false],
    [false, false, true, true],
  ]) // prettier-ignore
  // Its next turn is told what the others wrote meanwhile, and not what it read and wrote itself.
  await say('@coder [long:basic] go on')
  await allEnded(2)
  const next = String(
    db.sqlite
      .prepare('SELECT admission_input AS told FROM message_runs ORDER BY rowid DESC')
      .get()!['told'],
  )
  expect(next.split('since your last turn:')[1]!.trim().split('\n').filter(Boolean)).toEqual([
    'reviewer: I looked at the docs.',
    '@coder [long:basic] go on',
  ])
})

test('it reads the last ones and writes nothing more: no empty message, and the person is told', async () => {
  await firstQuestion('below-quiet')
  await twoMore()
  expect(read().slice(-3)).toEqual([
    ['you', 'when is it ready?'],
    ['you', 'and the docs?'],
    ['agent', 'The agent read this and wrote nothing more.'],
  ])
  expect(read().slice(1, 4)).toEqual([ONE, ['you', 'is the date in?'], TWO])
})

test('Stop on the newest part, and on the one above from a page that hasn’t heard yet', async () => {
  await firstQuestion()
  const above = agents()[0]!.id
  const said = await request('POST', `/api/rooms/${roomId}/messages/${above}/stop`)
  expect(said.statusCode, said.body).toBeLessThan(300)
  await allEnded()
  expect(read().slice(0, 3)).toEqual([['you', '[long:below]'], ONE, ['you', 'is the date in?']])
  const last = read().at(-1)!
  expect(last.slice(0, 1)).toEqual(['agent'])
  expect(last.at(-1)).toBe('This run was stopped.')
  expect(last.at(-2)).toBe('About “is the date in?”: yes, that is in.')
  // Tried again on the part it ended in; the one above can't be.
  const again = (id: string) => request('POST', `/api/rooms/${roomId}/messages/${id}/retry`)
  expect((await again(above)).statusCode).toBe(409)
  expect((await again(agents().at(-1)!.id)).statusCode).toBe(202)
  await has('I start with')
  await until(() => expect(runs()).toHaveLength(2))
  await until(() => expect(runs()[1]!.status).toBe('running'))
  await stop()
  await allEnded(2)
})

test('a restart of Score in the middle: nothing is lost, doubled or out of order', async () => {
  await firstQuestion()
  const before = read()
  await reboot()
  await allEnded()
  const after = read()
  expect(after.slice(0, 3)).toEqual(before.slice(0, 3))
  expect(after).toHaveLength(4)
  expect(JSON.stringify(after).match(/yes, that is in/g)).toHaveLength(1)
  expect(agents().map((one) => one.streaming)).toEqual([false, false])
})

test('a restart after a message was read and before the first word about it: that it was cut off stands below it', async () => {
  await begin()
  await say('@coder [long:below-late]')
  await has('I start with')
  await say('@coder is the date in?')
  await until(() => expect(agents()).toHaveLength(2))
  expect(agents()[1]).toMatchObject({ parts: [], streaming: true })
  await reboot()
  await allEnded()
  expect(read()).toEqual([
    ['you', '[long:below-late]'],
    ['agent', 'I start with the tests of the import.'],
    ['you', 'is the date in?'],
    ['agent', expect.stringContaining('Score restarted while this ran.')],
  ])
  expect(agents().map((one) => [one.streaming, one.goesOn === true])).toEqual([[false, true], [false, false]]) // prettier-ignore
})

async function helperAtWork() {
  await begin()
  await say('@coder [long:below-cards]')
  await has('I start with')
  await say('@coder is the date in?')
  await has('Yes, the date is in.')
  expect(agents()).toHaveLength(2)
}
/** The agent in the background, as its step, the card "Subagents" and Work status have it. */
const helper = () => {
  const part = agents()[0]!.parts.find((one) => one.kind === 'tool' && one.tool === 'Agent')
  const [run] = runs()
  const job = String(db.sqlite.prepare('SELECT job_id FROM message_runs WHERE run_id = ?').get(run!.id)!['job_id']) // prettier-ignore
  return {
    step: part?.kind === 'tool' ? part.subagent : undefined,
    card: subagentRowsOf(db.sqlite, job).map(({ state }) => state),
    work: readWork(db.sqlite, run!.id)?.agents.map(({ state }) => state),
  }
}

test('an agent in the background that began above works on there, ends there, and the changed file stands once', async () => {
  await helperAtWork()
  await until(() => expect(helper()).toMatchObject({ step: { status: 'running' }, card: ['running'], work: ['running'] })) // prettier-ignore
  await say('@coder when is it ready?')
  await allEnded()
  expect(helper()).toMatchObject({ step: { status: 'done', toolCalls: 2 }, card: ['done'] })
  expect(agents().map(({ beganAbove }) => beganAbove ?? false)).toEqual([false, true, true])
})

test('one that never told its end counts as done after a turn that ended well', async () => {
  await helperAtWork()
  await say('@coder when is it ready? never mind the others')
  await allEnded()
  await until(() => expect(helper()).toMatchObject({ step: { status: 'done' }, card: ['done'], work: ['done'] })) // prettier-ignore
})

test('one that works when Score restarts doesn’t go on, and says so', async () => {
  await helperAtWork()
  await reboot()
  await allEnded()
  await until(() => expect(helper()).toMatchObject({ step: { status: 'failed' }, card: ['failed'], work: ['stopped'] })) // prettier-ignore
})

test('deleting what stands below takes the line under the part above away', async () => {
  await firstQuestion()
  await stop()
  await allEnded()
  const [above, below] = agents()
  expect(above!.goesOn).toBe(true)
  const gone = await request('DELETE', `/api/rooms/${roomId}/messages/${below!.id}`)
  expect(gone.statusCode, gone.body).toBeLessThan(300)
  expect(agents().map((one) => [one.id, one.goesOn ?? false])).toEqual([[above!.id, false]])
})
