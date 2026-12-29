import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chatWork } from '../../src/domain/work-status/chat.ts'
import { homeWork } from '../../src/domain/work-status/home.ts'
import { beforeOf, chatOpened, saveList } from '../../src/domain/work-status/lists.ts'
import { StepList } from '../../src/domain/work-status/step-list.ts'
import {
  chat,
  home,
  list,
  NOTHING,
  NOW,
  over,
  put,
  read,
  s,
  seen,
  sqlite,
  tick,
  time,
  turn,
} from './world.ts'

// Decision 260: what a chat and Home say of the lists, from the real tables, whatever became of the turns.

const LIVE = ['running', 'waiting_for_approval', 'queued']
test('any order of records, ends, restarts and stops: done is what the agent said is done, and the counts are those of the rows', () => {
  let n = 0
  const saidArb = fc.array(
    fc.record({
      text: fc.constantFrom('Read', 'Write', 'Test', 'Ship'),
      state: fc.constantFrom('to_do' as const, 'doing' as const, 'done' as const),
    }),
    { maxLength: 5 },
  )
  const endArb = fc.constantFrom('completed', 'failed', 'cancelled', 'interrupted', ...LIVE)
  const turnArb = fc.record({
    ...{ agent: fc.constantFrom('a', 'b', 'c'), lists: fc.array(saidArb, { maxLength: 3 }) },
    ...{ end: endArb, sameWork: fc.boolean(), stopped: fc.boolean() },
  })
  fc.assert(
    fc.property(fc.array(turnArb, { minLength: 1, maxLength: 6 }), (turns) => {
      const jobId = chat(`any${++n}`)
      const told = new Map<string, Set<string>>()
      let chain = 'first'
      turns.forEach(({ agent, lists, end, sameWork, stopped }, i) => {
        if (!sameWork) chain = `chain-${i}`
        const runId = turn(`r${n}-${i}`, jobId, { agent_id: agent, chain_id: chain, stop_requested_at: stopped ? NOW : null }) // prettier-ignore
        const done = told.get(agent) ?? new Set<string>()
        told.set(agent, done)
        // A restart in between: the next records find only what was written down.
        const steps = new StepList(beforeOf(sqlite, runId))
        for (const said of lists) {
          for (const one of said) if (one.state === 'done') done.add(one.text)
          steps.whole(said, true, tick())
          saveList(sqlite, runId, steps.value(), tick())
        }
        if (LIVE.includes(end))
          sqlite.prepare('UPDATE runs SET status = ? WHERE id = ?').run(end, runId) // prettier-ignore
        else over(runId, end)
      })
      for (const all of [false, true]) {
        const work = read(jobId, all)
        expect(new Set(work.agents.map((one) => one.agentId)).size).toBe(work.agents.length)
        for (const one of work.agents) {
          const has = (state: string) => one.steps.filter((step) => step.state === state)
          expect(one.steps.length + one.stepsLeft).toBe(one.total)
          expect(has('done')).toHaveLength(one.done)
          for (const step of has('done')) expect(told.get(one.agentId)).toContain(step.text)
          // What an earlier request left is over, whatever the agent does now.
          const isLive = !one.listIsOver && ['works', 'asks'].includes(one.state)
          if (!isLive) expect(has('doing')).toEqual([])
          if (isLive || (one.state === 'waits' && !one.listIsOver)) expect(has('left')).toEqual([])
          else expect(has('to_do')).toEqual([])
        }
        expect(work.done).toBe(work.agents.reduce((sum, one) => sum + one.done, 0))
        expect(work.total).toBe(work.agents.reduce((sum, one) => sum + one.total, 0))
        expect(work.show).toBe(work.total > 0)
      }
      // Home has the chat exactly while somebody works, asks or failed there.
      const line = home().lines.find((one) => one.jobId === jobId)
      const isAtWork = turns.some(({ end }) => LIVE.includes(end))
      if (isAtWork) expect(line).toBeDefined()
      expect(line?.kind === 'failed').toBe(
        !turns.some(({ end }) => end === 'waiting_for_approval') &&
          ['a', 'b', 'c'].some((agent) => {
            const at = turns.findLastIndex((one) => one.agent === agent)
            const last = turns[at]
            const isLive = turns.some((one) => one.agent === agent && LIVE.includes(one.end))
            return !isLive && last && !last.stopped && ['failed', 'interrupted'].includes(last.end) // prettier-ignore
          }),
      )
    }),
    { numRuns: 60 },
  )
})

test('a stop, a restart and an error leave open steps not finished; what was done stays done', () => {
  const jobId = chat('ends')
  for (const [status, state] of [
    ['cancelled', 'stopped'],
    ['interrupted', 'restarted'],
    ['failed', 'failed'],
    ['completed', 'done'],
  ] as const) {
    // prettier-ignore
    const runId = turn(`end-${status}`, jobId)
    list(runId, s('Read', 'done'), s('Write', 'doing'), s('Test'))
    over(runId, status)
    expect(seen(read(jobId))).toEqual([['coder', state, 'Read: done', 'Write: left', 'Test: left']])
    expect(read(jobId)).toMatchObject({ done: 1, total: 3 })
    // It was begun, and the card says so.
    expect(read(jobId).agents[0]!.steps[1]!.startedAt).not.toBeNull()
  }
})

test('a finished list stays through a short question, and goes when the next one comes', () => {
  const jobId = chat('stays')
  list(turn('one', jobId), s('Read', 'done'))
  over('one', 'completed')
  turn('question', jobId)
  expect(seen(read(jobId))).toEqual([['coder', 'works', 'Read: done']])
  expect(read(jobId).agents[0]).toMatchObject({ runId: 'question', listIsOver: true })
  over('question', 'completed')
  expect(seen(read(jobId))).toEqual([['coder', 'done', 'Read: done']])
  list(turn('two', jobId), s('Write', 'doing'))
  expect(seen(read(jobId))).toEqual([['coder', 'works', 'Write: doing']])
  over('two', 'completed')
  // Gone back behind that turn: the list before it is the newest one that still stands.
  sqlite.exec("UPDATE message_runs SET rewound_at = 'now' WHERE run_id = 'two'")
  expect(seen(read(jobId))).toEqual([['coder', 'done', 'Read: done']])
})

test('a short question has no card, and a room shows who works without a list', () => {
  const jobId = chat('room')
  turn('a', jobId, { agent_id: 'a', chain_id: 'ask' })
  expect(read(jobId)).toMatchObject({
    show: false,
    total: 0,
    agents: [{ state: 'works', total: 0 }],
  })
  list('a', s('Read', 'done'), s('Write', 'doing'))
  turn('b', jobId, { agent_id: 'b', chain_id: 'ask' })
  expect(read(jobId)).toMatchObject({ show: true, done: 1, total: 2 })
  expect(seen(read(jobId))).toEqual([['a', 'works', 'Read: done', 'Write: doing'], ['b', 'works']]) // prettier-ignore
  // Its turn is over and that of the other isn't: it waits, and nothing of it is being done.
  over('a', 'completed')
  expect(seen(read(jobId))[0]).toEqual(['a', 'waits', 'Read: done', 'Write: to_do'])
})

test('one that asks says what, in the chat and on Home', () => {
  const jobId = chat('asks')
  list(turn('ask', jobId, {}, 'waiting_for_approval'), s('Install', 'doing'), s('Test'))
  put('approvals', { id: 'ap', run_id: 'ask', phase: 'human_pending', visible: 1, description: 'May I install\na package?', created_at: time(5) }) // prettier-ignore
  expect(read(jobId).agents[0]).toMatchObject({ state: 'asks', ask: { id: 'ap', kind: 'approval', text: 'May I install a package?' } }) // prettier-ignore
  expect(home()).toMatchObject({
    counts: { asks: 1, failed: 0, works: 0 },
    lines: [{ kind: 'asks', ask: 'May I install a package?', askKind: 'approval', step: 'Install', next: ['Test'], at: time(5) }], // prettier-ignore
  })
  // A question without words is still known to be one.
  sqlite.exec('DELETE FROM approvals')
  put('agent_questions', { id: 'q', run_id: 'ask', status: 'pending', question: ' ', created_at: time(6) }) // prettier-ignore
  expect(home().lines).toMatchObject([{ kind: 'asks', ask: '', askKind: 'question' }])
})

test('the list of a goal belongs to its round and to the chat that the person sees', () => {
  const jobId = chat('goal')
  put('goals', { id: 'g', room_id: 'goal', job_id: jobId, state: 'running', round: 1, updated_at: time(1) }) // prettier-ignore
  const hidden = `goal-${'0'.repeat(24)}`
  const work = chat(hidden)
  put('goal_rooms', { chat_job_id: jobId, room_id: hidden, job_id: work })
  const step = (runId: string, round: number | null, agent = 'coder') => {
    turn(runId, work, { agent_id: agent, chain_id: 'the goal' })
    if (round !== null)
      put('goal_parts', {
        id: `p-${runId}`,
        goal_id: 'g',
        round,
        agent_id: agent,
        state: 'working',
      })
    put('goal_steps', { goal_id: 'g', part_id: round === null ? null : `p-${runId}`, turn_id: `t-${runId}`, agent_id: agent, state: 'read' }) // prettier-ignore
  }
  // It only fills in the card: nothing of it is kept.
  step('draft', null)
  expect(list('draft', s('Read', 'doing'))).toEqual([])
  over('draft', 'completed')

  step('one', 1)
  expect(list('one', s('Read', 'done'), s('Write', 'doing'))).toMatchObject([
    {
      type: 'work-status.changed',
      data: { roomId: 'goal', jobId, runId: 'one', done: 1, total: 2 },
    },
  ])
  expect(read(jobId)).toMatchObject({
    goal: { goalId: 'g', round: 1 },
    agents: [{ roomId: hidden }],
  })
  over('one', 'completed')
  // Between two turns of the round it waits, and Home still shows the chat, never the hidden room.
  expect(seen(read(jobId))).toEqual([['coder', 'waits', 'Read: done', 'Write: to_do']])
  expect(home().lines).toMatchObject([{ roomId: 'goal', kind: 'works', step: null, next: ['Write'] }]) // prettier-ignore

  sqlite.exec('UPDATE goals SET round = 2')
  step('two', 2)
  list('two', s('Read', 'done'), s('Write', 'done'), s('Test', 'doing'))
  const now = read(jobId, true)
  expect(now.goal).toEqual({ goalId: 'g', round: 2 })
  // What round 1 did isn't done by round 2 once more.
  expect(seen(now)).toEqual([['coder', 'works', 'Write: done', 'Test: doing']])
  expect(now.earlier).toMatchObject([
    { round: 1, done: 1, total: 2, agents: [{ steps: [{ state: 'done' }, { state: 'left' }] }] },
  ])
  expect(read(jobId).earlier).toEqual([])

  // A goal that goes on by itself after an error is no failure.
  over('two', 'failed')
  expect(home()).toMatchObject({ counts: { failed: 0, works: 1 } })
  sqlite.exec("UPDATE goals SET state = 'paused', pause_reason = 'step', pause_note = 'It broke.', paused_at = '2026-01-01T00:00:00.000Z'") // prettier-ignore
  expect(home().lines).toMatchObject([{ kind: 'asks', ask: 'It broke.' }])
  // One that the person stopped is no news to them.
  sqlite.exec("UPDATE goals SET pause_reason = 'you'")
  expect(home().lines).toEqual([])
})

test('a chat that failed leaves Home once it was opened, on every screen, and comes back only with another failure', () => {
  const jobId = chat('fails')
  list(turn('bad', jobId), s('Read', 'done'), s('Write', 'doing'))
  over('bad', 'failed')
  expect(home().lines).toMatchObject([{ kind: 'failed', step: 'Write', restarted: false }])
  expect(chatOpened(sqlite, jobId, NOW)).toMatchObject([{ data: { jobId, runId: null } }])
  expect(chatOpened(sqlite, jobId, NOW)).toEqual([])
  expect(home().lines).toEqual([])
  turn('worse', jobId)
  over('worse', 'interrupted')
  expect(home().lines).toMatchObject([{ kind: 'failed', restarted: true, step: null }])
  // Tried again: it works, and then it is well.
  turn('again', jobId)
  expect(home().lines).toMatchObject([{ kind: 'works' }])
  over('again', 'completed')
  expect(home().lines).toEqual([])
})

test('Home leaves out what stands in no list of chats', () => {
  turn('archived', chat('archived', { archived: 1 }))
  turn('hidden', chat(`goal-${'1'.repeat(24)}`))
  turn('summary', chat('summary'), { purpose: 'summary' })
  turn('workflow', chat('workflow'), { orchestration_attempt_id: 'attempt' })
  const gone = chat('gone')
  turn('deleted', gone)
  sqlite.prepare("UPDATE jobs SET deleted_at = 'now' WHERE id = ?").run(gone)
  expect(home()).toMatchObject({ lines: [], counts: { works: 0 } })
})

test('of long lists a chat reads what is near, and everything only when asked', () => {
  const jobId = chat('long')
  const said = Array.from({ length: 300 }, (_, n) => s(`Step ${n}`, n < 150 ? 'done' : n === 150 ? 'doing' : 'to_do')) // prettier-ignore
  list(turn('long', jobId), ...said)
  const [one] = read(jobId).agents
  expect([one!.steps.length, one!.stepsLeft, one!.done, one!.total]).toEqual([41, 259, 150, 300])
  expect(one!.steps.some((step) => step.state === 'doing')).toBe(true)
  expect(read(jobId, true).agents[0]!.steps).toHaveLength(300)
})

test('with 2,000 chats that rest, Home reads none of them', () => {
  sqlite.exec('BEGIN')
  for (let n = 0; n < 2_000; n++) {
    const jobId = chat(`rest${n}`)
    for (const runId of [`x${n}`, `y${n}`]) {
      list(turn(runId, jobId), s('Read', 'done'))
      over(runId, 'completed')
    }
  }
  sqlite.exec('COMMIT')
  list(turn('live', chat('live')), s('Read', 'doing'))
  const [plans, asked]: [string[], string[]] = [[], []]
  const prepare = sqlite.prepare.bind(sqlite)
  const watched = new Proxy(sqlite, {
    get: (db, key) =>
      key === 'prepare'
        ? (sql: string) => {
            asked.push(sql)
            const bare = sql.replace(/\?\d*/g, () => 'NULL')
            plans.push(...prepare(`EXPLAIN QUERY PLAN ${bare}`).all().map((row) => `${String(row['detail'])} IN ${sql}`)) // prettier-ignore
            return prepare(sql)
          }
        : (Reflect.get(db, key) as unknown),
  })
  expect(homeWork(watched, NOW).lines).toHaveLength(1)
  // No reply is opened, and the lists of all chats are read together.
  expect(asked.filter((sql) => /\bparts\b/.test(sql))).toEqual([])
  const reads = asked.length
  list(turn('live2', chat('live2')), s('Read', 'doing'))
  asked.length = 0
  expect(homeWork(watched, NOW).lines).toHaveLength(2)
  // Only the name of the second chat, and whether it is shown.
  expect(asked.length - reads).toBeLessThanOrEqual(2)
  chatWork(watched, 'job-live', NOTHING, true)
  const big = /^SCAN (?:m|r|l|j|message_runs|runs|work_lists|jobs|rooms|messages)\b/
  expect(plans.filter((plan) => big.test(plan))).toEqual([])
})
