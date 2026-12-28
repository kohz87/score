import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { LongWork } from '@score/contract'
import { takeBack } from '../../src/domain/turn-messages.ts'
import { FORGOTTEN_MS, Forgotten } from '../../src/runtimes/coding/long-work/forgotten.ts'
import { NEEDS_UNIT } from '../../src/runtimes/coding/service-long.ts'
import {
  beforeEachHarness,
  coding,
  db,
  fake,
  ingest,
  launches,
  processLaunches,
  request,
  roomId,
  runs,
  say,
  setEnv,
  workspace,
} from './coding-units-runtime-helpers.ts'
import {
  allEnded,
  answer,
  begin,
  calls,
  cards,
  count,
  grants,
  leftRunning,
  nothingLeft,
  notes,
  press,
  questions,
  reboot,
  running,
  stop,
  text,
  TRIED,
  until,
  untilAsked,
} from './coding-long-helpers.ts'

// LW-2: what a long turn waits for, and that nothing it waits for can be forgotten. Each of these was found by the second review.

beforeEach(beforeEachHarness)
afterEach(nothingLeft)

test('LW2-i: a message written while the unit starts is read, and the turn ends', async () => {
  let wrote = false
  await begin({
    unit: {
      run: async (file, args) => {
        const done = await fake.run(file, args)
        if (file.endsWith('systemd-run') && !args.includes('--wait') && !wrote) {
          wrote = true
          await say('@coder and this too')
        }
        return done
      },
    },
  })
  await say('@coder [long:message]')
  await allEnded()
  expect(wrote).toBe(true)
  expect(runs()).toMatchObject([{ status: 'completed' }])
  expect(text()).toContain('and this too')
  expect(count("message_runs WHERE state = 'pending'")).toBe(0)
})

test('a message that is taken back before it is read: the program is told', async () => {
  await begin()
  await say('@coder [long:taken-back]')
  await until(() => expect(runs()[0]?.status).toBe('running'))
  const said = await say('@coder never mind')
  await until(() => expect(count("message_runs WHERE state = 'pending'")).toBe(1))
  const messageId = db.sqlite
    .prepare("SELECT parent_message_id AS id FROM message_runs WHERE state = 'pending'")
    .get()!['id'] as string
  expect(said.body).toContain(messageId)
  // It has it by now, or gets both at once.
  await new Promise((resolve) => setTimeout(resolve, 300))
  await ingest.submit({
    ...{ source: 'rooms', identity: 'test:back' },
    apply: ({ sqlite, now }) => [
      ...takeBack(sqlite, messageId, now),
      { type: 'typing', data: { roomId, agentId: 'coder', text: null } },
      { type: 'message.deleted', data: { roomId, messageId } } as never,
    ],
  })
  await allEnded()
  expect(text()).toContain('has taken back a message')
  expect(text()).toContain('never mind')
})

test('no unit: nothing is started, and the turn says why', async () => {
  await begin({ noUnit: true })
  await say('@coder [long:stop]')
  await allEnded()
  expect(runs()).toMatchObject([{ status: 'failed', error: NEEDS_UNIT }])
  expect(processLaunches).toBe(0)
  expect(notes()).toEqual([])
})

test('Stop asks the program first, then the unit ends what is left, also what left its group', async () => {
  await begin()
  await say('@coder [long:stop]')
  await running('bg1')
  await stop()
  await allEnded()
  expect(notes().flatMap(({ told }) => told ?? [])).toEqual(['stop_task', 'interrupt'])
  expect(leftRunning()).toEqual([])
})

// ---- questions of the program

test('two cards for the same: each answer is told, and each yes counts once', async () => {
  await begin({ askTimes: { waitMs: 150 } })
  await say('@coder [long:two-asks]')
  await untilAsked(2)
  await until(() =>
    expect(text().match(/Nobody has answered yet/g)?.length ?? 0).toBeGreaterThan(1),
  )
  const [one, two] = cards()
  await answer(one!.id, 'once')
  await until(() => expect(count('coding_allows')).toBe(1))
  expect(cards()).toMatchObject([{ status: 'approved' }, { status: 'pending' }])
  await answer(two!.id, 'deny')
  await allEnded()
  expect(text()).toContain('again: allow')
  expect(text()).toContain('The person said no')
  expect(cards()).toHaveLength(2)
  expect(count('coding_allows')).toBe(1)
})

test('LW2-j: an own agent is named on its card, and its "always" is only for its own copy', async () => {
  await begin()
  await say('@coder [long:own-agents]')
  const [card] = await untilAsked()
  const copy = join(workspace, '.claude', 'worktrees', 'agent-own1')
  expect(existsSync(copy)).toBe(true)
  expect(JSON.stringify(card)).toContain('Asked by its own agent “Build the list”')
  expect(JSON.stringify(card)).toContain(copy)
  await answer(card!.id, 'session')
  // The turn itself asks for the same in the main folder: a card of its own.
  await until(() => expect(cards()).toHaveLength(2))
  expect(JSON.stringify(cards()[1])).not.toContain('own agent')
  await answer(cards()[1]!.id, 'deny')
  await allEnded()
  expect(grants()).toHaveLength(1)
  // One that nobody has heard of gets nothing, and no card.
  expect(text()).toContain('deny: Score can’t tell in which folder this would run')
  expect(cards()).toHaveLength(2)
})

test('a late yes to an own agent is told as that agent’s, with its folder', async () => {
  await begin({ askTimes: { waitMs: 150 } })
  await say('@coder [long:own-agents]')
  const [card] = await untilAsked()
  await until(() => expect(text()).toContain('Nobody has answered yet'))
  await answer(card!.id, 'once')
  await until(() => expect(text()).toContain('about a question of your own agent'))
  expect(text()).toContain('(own1), not about one of yours')
  expect(text()).toContain('agent-own1, and the answer is only for that folder')
  await stop().catch(() => undefined)
  await allEnded()
})

test('a clock that is set back doesn’t make a question wait longer', async () => {
  await begin({ askTimes: { waitMs: 500 } })
  await say('@coder [long:ask]')
  await untilAsked()
  const real = Date.now
  const back = vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000)
  await until(() => expect(text()).toContain('Nobody has answered yet'))
  back.mockRestore()
  await stop()
  await allEnded()
})

// ---- questions of Score

test('a version it wasn’t tried with waits with a card that says why, and goes on after an update', async () => {
  await begin({ version: '2.1.355', maxTurnMs: 100 })
  await say('@coder [long:background]')
  await until(() => expect(questions()).toHaveLength(1))
  expect(questions()[0]!.question).toMatch(/hasn’t been tried for it with Claude Code 2\.1\.355/)
  // Longer than an ordinary turn may take: no clock runs.
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(runs()).toMatchObject([{ status: 'queued' }])
  expect(launches()).toEqual([])
  await press(0, 0)
  await until(() => expect(questions()).toHaveLength(2))
  expect(questions()[1]!.question).toMatch(/^That is still so/)
  setEnv('SCORE_CODING_FAKE_VERSION', TRIED)
  await press(1, 0)
  await allEnded()
  expect(calls()[0]!.args).toContain('--input-format')
  await until(() => expect(questions().map((one) => one.status)).toEqual(['answered', 'answered']))
})

test('or the person takes an ordinary turn', async () => {
  await begin({ version: '2.1.355' })
  await say('@coder hello')
  await press(0, 1)
  await allEnded()
  expect(runs()[0]!.status).toBe('completed')
  expect(calls()[0]!.args).not.toContain('--input-format')
})

test('Score restarts during that wait: the message isn’t lost, and it asks again', async () => {
  await begin({ version: '2.1.355' })
  await say('@coder [long:background] KIWI')
  await until(() => expect(questions()).toHaveLength(1))
  const again = async (version: string) => {
    await reboot({ version })
    await coding.recover()
    expect(runs()).toMatchObject([{ status: 'queued', error: null }])
    expect(launches()).toEqual([])
    await coding.goOn()
  }
  await again('2.1.355')
  await until(() => expect(questions().map((one) => one.status)).toEqual(['withdrawn', 'pending']))
  // The next Score knows the version: no card is needed any more.
  await again(TRIED)
  await allEnded()
  expect(runs()).toMatchObject([{ status: 'completed', error: null }])
  expect(calls()).toHaveLength(1)
  expect(calls()[0]!.prompt).toContain('KIWI')
  await until(() => expect(questions().map((one) => one.status)).not.toContain('pending'))
  // A turn that ran is not done twice.
  await reboot()
  await coding.recover()
  await coding.goOn()
  expect(calls()).toHaveLength(1)
})

test('Stop ends that wait, and its card', async () => {
  await begin({ version: '2.1.355' })
  await say('@coder [long:background]')
  await until(() => expect(questions()).toHaveLength(1))
  await stop()
  await allEnded()
  expect(runs()[0]!.status).toBe('cancelled')
  await until(() => expect(questions()[0]!.status).toBe('withdrawn'))
  expect(launches()).toEqual([])
})

test('a forgotten server: the person is told after a while what runs, and can stop it', async () => {
  await begin({ forgottenMs: 300 })
  await say('@coder [long:server]')
  await until(() => expect(questions()).toHaveLength(1))
  expect(questions()[0]!.question).toContain('- pnpm dev')
  await press(0, 0)
  await allEnded()
  expect(runs()[0]).toMatchObject({ status: 'completed', error: null })
  expect(text()).toContain('it was stopped.')
  expect(leftRunning()).toEqual([])
})

test('"let it run" is asked once, and what ends by itself takes its card along', async () => {
  await begin({ forgottenMs: 200 })
  await say('@coder [long:server]')
  await press(0, 1)
  await new Promise((resolve) => setTimeout(resolve, 900))
  expect(questions()).toHaveLength(1)
  expect(coding.workOf(runs()[0]!.id)?.state).toBe('waiting')
  await stop()
  await allEnded()
  await say('@coder [long:background]')
  await until(() => expect(questions()).toHaveLength(2))
  await allEnded(2)
  await until(() => expect(questions()[1]!.status).toBe('withdrawn'))
})

test('a card about what was left running that was taken back comes again while the same still runs', async () => {
  vi.useFakeTimers()
  const server = { id: 'bg1', text: 'pnpm dev', state: 'running' }
  let state = 'waiting'
  const asked: ((answer: string | null) => void)[] = []
  const forgotten = new Forgotten({
    work: () => ({ state, commands: [server], agents: [] }) as unknown as LongWork,
    ask: () => {
      let end: (answer: string | null) => void = () => undefined
      const said = new Promise<string | null>((resolve) => (end = resolve))
      asked.push(end)
      return { answer: said, withdraw: () => end(null) }
    },
    stop: () => undefined,
  })
  const hour = async () => {
    forgotten.look()
    await vi.advanceTimersByTimeAsync(FORGOTTEN_MS)
  }
  await hour()
  expect(asked).toHaveLength(1)
  // It works for a moment, so the card goes; then it rests beside the same server.
  state = 'working'
  await hour()
  state = 'waiting'
  await hour()
  expect(asked).toHaveLength(2)
  asked[1]!('Let it run')
  state = 'working'
  await hour()
  state = 'waiting'
  await hour()
  expect(asked).toHaveLength(2)
  forgotten.end()
  vi.useRealTimers()
})

test('an answer for a question that isn’t open changes nothing', async () => {
  expect(coding.answerQuestion({ runId: 'x', promptId: 'y', answer: 'z' })).toBe('not_pending')
  expect((await request('GET', '/api/questions')).json()).toMatchObject({ items: [] })
})
