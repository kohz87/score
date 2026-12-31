import fc from 'fast-check'
import { expect, test } from 'vitest'
import { newestStep } from '../../src/domain/work-status/turns.ts'
import { chatRunning } from '../../src/runtimes/coding/long-work/running.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { chat, goal, home, list, NOW, over, put, read, s, sqlite, step, tick, turn } from './world.ts' // prettier-ignore

// Decision 278: an agent that works without a current step of a list says what it does now, from its newest step.

const now = (jobId: string) => read(jobId).agents.map((one) => one.now)

test('the list of before is done and no new one is there yet: the chat and Home have its newest step', () => {
  const jobId = chat('now')
  list(turn('one', jobId), s('Read', 'done'))
  over('one', 'completed')
  turn('two', jobId)
  expect(read(jobId).agents).toMatchObject([{ listIsOver: true, state: 'works', now: 'Thinking' }])
  expect(home().lines).toMatchObject([{ kind: 'works', step: null, now: 'Thinking' }])
  step('two', 'Bash', 'node scripts/x.mjs --all', { says: 'Count the orders' })
  step('two', 'Write', '/work/src/import.ts')
  // It stays between two steps, ended or not.
  for (const status of ['running', 'ok']) {
    sqlite.prepare('UPDATE tool_calls SET status = ?').run(status)
    expect(now(jobId)).toEqual(['Write: /work/src/import.ts'])
  }
  step('two', 'Bash', 'node scripts/x.mjs --all', { says: 'Count the orders' })
  expect(now(jobId)).toEqual(['Bash: Count the orders'])
  expect(home().lines).toMatchObject([{ step: null, now: 'Bash: Count the orders' }])
  // What only keeps its list or looks a tool up is no news, nor is what its own agents do.
  for (const tool of [
    'TodoWrite',
    'TaskCreate',
    'TaskUpdate',
    'TaskList',
    'TaskGet',
    'ToolSearch',
    'todo',
    'todo_list',
  ])
    step('two', tool, '{}')
  step('two', 'Read', 'of-a-sub-agent.ts', { parent_call_id: 'toolu_1' })
  expect(now(jobId)).toEqual(['Bash: Count the orders'])
  // Its new list says it itself.
  list('two', s('Write', 'doing'))
  expect(home().lines).toMatchObject([{ step: 'Write' }])
  expect(home().lines[0]).not.toHaveProperty('now')
  over('two', 'completed')
  expect(now(jobId)).toEqual([null])
})

test('of two open steps the one that still runs, though the later one is over; a refused one is told no more', () => {
  const jobId = chat('two')
  turn('run', jobId)
  const is = (tool: string, status: string, ended: string | null = null) =>
    sqlite.prepare('UPDATE tool_calls SET status = ?, ended_at = ? WHERE tool = ?').run(status, ended, tool) // prettier-ignore
  const shown = () => read(jobId).agents[0]!
  const first = tick()
  step('run', 'Bash', 'pnpm test', { status: 'running', started_at: first })
  step('run', 'Read', 'a.md', { status: 'running' })
  expect(shown().now).toBe('Read: a.md')
  is('Read', 'ok')
  expect(shown()).toMatchObject({ now: 'Bash: pnpm test', nowSince: first })
  is('Bash', 'ok')
  expect(shown().now).toBe('Read: a.md')
  // Refused, and nothing else runs: since then it thinks.
  const refused = tick()
  is('Read', 'error', refused)
  expect(shown()).toMatchObject({ now: 'Thinking', nowSince: refused })
  expect(home().lines).toMatchObject([{ now: 'Thinking', nowSince: refused }])
  is('Bash', 'running')
  expect(shown().now).toBe('Bash: pnpm test')
})

test('one whose end was never told gives way to what began much later; the time of one that is over isn’t told', () => {
  const jobId = chat('untold')
  turn('run', jobId)
  const shown = () => read(jobId).agents[0]!
  const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString()
  step('run', 'Bash', 'pnpm test', { status: 'running', started_at: at(0) })
  step('run', 'Read', 'a.md', { status: 'ok', started_at: at(2) })
  expect(shown()).toMatchObject({ now: 'Bash: pnpm test', nowSince: at(0) })
  step('run', 'Edit', 'b.ts', { status: 'ok', started_at: at(3) })
  expect(shown()).toMatchObject({ now: 'Edit: b.ts', nowSince: null })
  expect(home().lines).toMatchObject([{ now: 'Edit: b.ts', nowSince: null }])
  step('run', 'Write', 'c.ts', { status: 'running', started_at: at(4) })
  expect(shown()).toMatchObject({ now: 'Write: c.ts', nowSince: at(4) })
})

test('whether a command is told in the model’s words is said, and since when it does that', () => {
  const jobId = chat('said')
  turn('run', jobId)
  const shown = () => read(jobId).agents[0]!
  expect(shown()).toMatchObject({ now: 'Thinking', nowSince: shown().startedAt })
  step('run', 'Bash', 'Rscript count.R')
  expect(shown()).not.toHaveProperty('nowSaid')
  const since = tick()
  step('run', 'Bash', 'Rscript count.R', {
    says: 'Count the orders',
    started_at: since,
    status: 'running',
  })
  expect(shown()).toMatchObject({ now: 'Bash: Count the orders', nowSaid: true, nowSince: since })
  expect(home().lines).toMatchObject([{ nowSaid: true, nowSince: since }])
})

test('only a tool of a connector is told with two names: what another was given never looks like one', () => {
  const jobId = chat('names')
  turn('run', jobId)
  step('run', 'Linear: list_issues', '{"team":"x"}')
  expect(now(jobId)).toEqual(['Linear: list_issues: {"team":"x"}'])
  step('run', 'Skill', 'Jane: {"a":1}')
  expect(now(jobId)).toEqual(['Skill: Jane : {"a":1}'])
})

test('in a goal and in a room it is each agent’s own', () => {
  const jobId = chat('goal')
  goal(jobId, 'g')('one', 1)
  step('one', 'Read', 'a.md')
  expect(now(jobId)).toEqual(['Read: a.md'])
  expect(home().lines).toMatchObject([{ roomId: 'goal', now: 'Read: a.md' }])
  const room = chat('room')
  turn('a', room, { agent_id: 'a', chain_id: 'ask' })
  turn('b', room, { agent_id: 'b', chain_id: 'ask' })
  step('a', 'read_file', 'a.md')
  step('b', 'terminal', 'pnpm test')
  expect(now(room)).toEqual(['read_file: a.md', 'terminal: pnpm test'])
})

test('who waits for a yes, for its turn or for the background does nothing now', () => {
  const jobId = chat('waits')
  turn('asks', jobId, {}, 'waiting_for_approval')
  step('asks', 'Bash', 'rm x')
  expect(now(jobId)).toEqual([null])
  expect(home().lines[0]).not.toHaveProperty('now')
  sqlite.exec("UPDATE runs SET status = 'queued'")
  expect(now(jobId)).toEqual([null])
  expect(home().lines[0]).not.toHaveProperty('now')
  sqlite.exec("UPDATE runs SET status = 'running'")
  put('coding_work', { run_id: 'asks', state: '{}', updated_at: tick(), beside: 1 })
  expect(now(jobId)).toEqual(['Waits for what runs in the background'])
  expect(home().lines).toMatchObject([{ now: 'Waits for what runs in the background' }])
  sqlite.exec('UPDATE coding_work SET beside = 0')
  expect(now(jobId)).toEqual(['Bash: rm x'])
})

test('the strip above the message box says the same as the card', () => {
  const jobId = chat('strip')
  turn('long', jobId)
  const work = new WorkState('long')
  const input = { taskId: '1', status: 'completed' }
  const content = [{ type: 'tool_use', id: 'toolu_1', name: 'TaskUpdate', input }]
  work.record({ type: 'assistant', message: { content } }, NOW)
  put('coding_work', { run_id: 'long', state: JSON.stringify(work.value(NOW)), updated_at: NOW })
  step('long', 'Bash', 'node x.mjs', { says: 'Count the orders' })
  step('long', 'TaskUpdate', JSON.stringify(input))
  const turns = () => chatRunning(sqlite, jobId, NOW).turns.map((one) => one.now)
  expect(turns()).toEqual(['Bash: Count the orders'])
  expect(chatRunning(sqlite, jobId, NOW).turns).toMatchObject([{ nowSaid: true }])
  expect(turns()).toEqual(now(jobId))
})

test('whatever a step says: one line, as short as those of the lists, and no key in it', () => {
  const secret = `sk-ant-api03-${'a1B2'.repeat(20)}`
  const jobId = chat('keys')
  turn('run', jobId)
  const words = fc.string({ unit: 'grapheme', maxLength: 700 })
  fc.assert(
    fc.property(words, words, fc.boolean(), (before, after, own) => {
      const text = `${before} ${secret} ${after}`
      step('run', 'Bash', own ? 'x' : text, own ? { says: text } : {})
      const [one] = now(jobId)
      expect(one).not.toContain('a1B2')
      for (const sign of ['\n', '\r', '\x1b']) expect(one).not.toContain(sign)
      expect(one!.length).toBeLessThanOrEqual(500)
    }),
    { numRuns: 60 },
  )
})

test('after thousands of steps, also of its sub-agents, the newest and the one that runs are found by an index', () => {
  const jobId = chat('many')
  turn('run', jobId)
  sqlite.exec('BEGIN')
  step('run', 'Read', 'own.md')
  for (let n = 0; n < 5_000; n++) step('run', 'Read', `${n}.md`, { parent_call_id: 'toolu_1' })
  sqlite.exec('COMMIT')
  const plans: string[] = []
  const prepare = sqlite.prepare.bind(sqlite)
  const watched = new Proxy(sqlite, {
    get: (_db, key) =>
      key === 'prepare' &&
      ((sql: string) => {
        plans.push(...prepare(`EXPLAIN QUERY PLAN ${sql}`).all('run').map((row) => String(row['detail']))) // prettier-ignore
        return prepare(sql)
      }),
  })
  expect(newestStep(watched, 'run')?.now).toBe('Read: own.md')
  expect(plans).toEqual([
    'SEARCH tool_calls USING INDEX tool_calls_own (run_id=?)',
    'SEARCH tool_calls USING INDEX tool_calls_own_running (run_id=?)',
  ])
})
