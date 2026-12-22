import { expect, test } from 'vitest'
import { resetInterruptedAnswers } from '../../src/domain/questions.ts'
import { createOwnTools } from '../../src/runtimes/score/tools/own-tools.ts'
import { questionWorld, settled } from './ask-person-helpers.ts'
import { AT, copyOf, engineSuite } from './engine-helpers.ts'
import { ownWorld, permission, RUN } from './own-tools-helpers.ts'

engineSuite()

const HOUR = 3_600_000
const STOPPED = { state: 'error', text: 'This turn was stopped.' }
const NOBODY = { state: 'error', text: 'Nobody answered. Go on without it or stop.' }

test('the answer comes back as the person’s words; the place is given back and taken again', async () => {
  const world = questionWorld()
  const asked = world.ask({ question: ' Which one? ', options: ['main', 'develop'] })
  await settled()
  expect(world.list()).toMatchObject([
    {
      ...{ agentId: 'builder', runId: RUN, question: 'Which one?', options: ['main', 'develop'] },
      ...{ status: 'pending', expiresAt: new Date(Date.parse(AT) + HOUR).toISOString() },
    },
  ])
  expect(world.log).toEqual(['paused'])
  expect(world.tool.waiting(RUN)).toBe(true)
  // An answer that isn't one of the options is refused before it gets here.
  await expect(world.answer('release')).rejects.toThrow('Pick one of the options')
  expect(await world.answer('main')).toBe('applied')
  expect(await asked).toEqual({
    state: 'ok',
    text: '{"author":"the person","content":"main"}',
  })
  expect(world.log).toEqual(['paused', 'resumed'])
  expect(world.list()[0]).toMatchObject({ status: 'answered', delivery: 'applied' })
  await expect(world.answer('develop')).rejects.toThrow('no longer waiting')
  expect(world.tool.waiting(RUN)).toBe(false)
})

test('only the question that waits takes an answer', async () => {
  const world = questionWorld()
  const asked = world.ask(undefined, undefined, 'sr_1:1:7')
  await settled()
  const right = { agentId: 'builder', runId: RUN, promptId: 'sr_1:1:7' }
  for (const wrong of [{ agentId: 'lead' }, { runId: 'sr_2' }, { promptId: 'sr_1:1:8' }])
    expect(world.tool.answered({ ...right, ...wrong })).toBe('not_pending')
  // Saying so changes nothing: the tool reads the row.
  expect(world.tool.answered(right)).toBe('applied')
  await settled()
  expect(world.tool.waiting(RUN)).toBe(true)
  await world.answer('this one')
  expect((await asked).text).toContain('this one')
})

test('one question at a time, and the same one never twice', async () => {
  const world = questionWorld()
  const first = world.ask(undefined, undefined, 'sr_1:1:1')
  await settled()
  await expect(world.ask(undefined, undefined, 'sr_1:1:2')).rejects.toThrow('still waits')
  await world.answer('x')
  await first
  await expect(world.ask(undefined, undefined, 'sr_1:1:1')).rejects.toThrow('already asked')
  expect(world.list()).toHaveLength(1)
})

test.each([
  ['nothing in it', { question: '  ' }],
  ['a question of 2,001 characters', { question: 'x'.repeat(2001) }],
  ['five options', { question: 'x', options: ['1', '2', '3', '4', '5'] }],
  ['an option of 201 characters', { question: 'x', options: ['y'.repeat(201)] }],
  ['an empty option', { question: 'x', options: ['a', ' '] }],
  // It would be cut to 512 bytes, and the person would pick another text than was asked.
  ['an option of 600 bytes', { question: 'x', options: ['語'.repeat(200)] }],
  ['the same option twice', { question: 'x', options: ['a', 'a '] }],
  [
    'two keys as options',
    { question: 'x', options: ['sk-', 'sk-'].map((p, i) => p + `${i}aB3`.repeat(12)) },
  ],
  ['a field it does not have', { question: 'x', capability: 'y' }],
])('refused, with no card: %s', async (_, args) => {
  const { tool, db, list } = questionWorld()
  const other = await ownWorld()
  const runner = createOwnTools({
    handlers: { ...other.handlers, db },
    askPerson: tool,
    toolText: (bytes) => bytes.toString(),
    onError: () => undefined,
  })
  const result = await runner.run(permission('ask_person', args), new AbortController().signal)
  expect(result.state).toBe('error')
  expect(list()).toEqual([])
  await other.close()
})

test('after an hour nobody answered, and a later answer is not taken', async () => {
  const world = questionWorld()
  const asked = world.ask()
  await settled()
  expect(world.clock.step()).toBe(true)
  expect(await asked).toEqual(NOBODY)
  expect(world.clock.now() - Date.parse(AT)).toBe(HOUR)
  expect(world.list()[0]).toMatchObject({ status: 'expired', answeredBy: 'timeout' })
  expect(world.log).toEqual(['paused', 'resumed'])
  await expect(world.answer('late')).rejects.toThrow('no longer waiting')
})

test('an answer that was on its way when the hour ended still counts', async () => {
  const world = questionWorld()
  const asked = world.ask()
  await settled()
  const got = await world.answer('just in time', async () => {
    world.clock.step()
    await settled()
  })
  expect(got).toBe('applied')
  expect((await asked).text).toContain('just in time')
})

test('NEW-3: an answer whose arrival nobody announces is found soon after the hour', async () => {
  const world = questionWorld()
  const asked = world.ask()
  await settled()
  // On its way when the hour ends; then its last write goes through, but no event says so.
  world.db.sqlite.exec("UPDATE agent_questions SET delivery = 'delivering', answer = '\"late\"'")
  world.clock.step()
  await settled()
  world.db.sqlite.exec(
    "UPDATE agent_questions SET status = 'answered', delivery = 'applied', answered_by = 'you'",
  )
  expect(world.clock.step()).toBe(true)
  expect((await asked).text).toContain('late')
  expect(world.clock.now() - Date.parse(AT)).toBe(HOUR + 5000)
})

test('Stop closes the question, and an answer after it or on its way is not taken', async () => {
  for (const when of ['before', 'on its way'] as const) {
    const world = questionWorld()
    const stop = new AbortController()
    const asked = world.ask(undefined, stop.signal)
    await settled()
    if (when === 'before') stop.abort()
    else
      expect(
        await world.answer('yes', async () => {
          stop.abort()
          await settled()
        }),
      ).toBe('not_pending')
    expect(await asked).toEqual(STOPPED)
    expect(world.list()[0]).toMatchObject({ status: 'withdrawn', answer: null })
    if (when === 'before') await expect(world.answer('yes')).rejects.toThrow('no longer waiting')
    // A stopped turn takes no place again.
    expect(world.log).toEqual(['paused'])
  }
})

test('Stop while the turn waits for its place, and a place that never comes', async () => {
  const stop = new AbortController()
  const never = questionWorld({
    resume: (_run, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  })
  const asked = never.ask(undefined, stop.signal)
  await settled()
  await never.answer('yes')
  stop.abort()
  expect(await asked).toEqual(STOPPED)

  const broken = questionWorld({ resume: () => Promise.reject(new Error('no place')) })
  const lost = broken.ask()
  await settled()
  const caught = expect(lost).rejects.toThrow('no place')
  await broken.answer('yes')
  await caught
})

test('a question that something else closed lets the turn go on', async () => {
  const world = questionWorld()
  const asked = world.ask()
  await settled()
  await world.close()
  expect(await asked).toMatchObject({ state: 'error', text: expect.stringContaining('closed') })
  expect(world.log).toEqual(['paused', 'resumed'])
})

test('a restart at the same moment as the answer leaves no question open that nobody reads', async () => {
  for (const status of ['interrupted', 'running'] as const) {
    const world = questionWorld()
    void world.ask()
    await settled()
    const after = await new Promise<ReturnType<typeof copyOf>>((resolve) => {
      // The server is gone between the person's answer and its delivery.
      void world.answer('yes', () => {
        resolve(copyOf(world.db))
        return Promise.resolve()
      })
    })
    const question = () =>
      after.db.sqlite.prepare('SELECT status, delivery, answer FROM agent_questions').get()
    expect(question()).toMatchObject({ status: 'pending', delivery: 'delivering' })
    after.db.sqlite.prepare('UPDATE runs SET status = ?').run(status)
    after.db.tx((sqlite) => resetInterruptedAnswers(sqlite, AT))
    // A run that goes on, as one of Hermes can, may still be answered.
    const open = status === 'running'
    expect(question()).toEqual({
      ...{ status: open ? 'pending' : 'withdrawn', delivery: 'failed', answer: null },
    })
  }
})
