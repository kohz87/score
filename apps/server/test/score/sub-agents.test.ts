import { expect, test } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import { createFakeSandbox } from '../../src/runtimes/score/sandbox/fake-sandbox.ts'
import { MAX_TASKS, resultOf } from '../../src/runtimes/score/sub-agents/delegate.ts'
import { createFileTools } from '../../src/runtimes/score/tools/file-tools.ts'
import { RESULT_MAX_BYTES } from '../../src/runtimes/score/tools/limits.ts'
import { createSeenFiles } from '../../src/runtimes/score/tools/seen-files.ts'
import { deleteScoreRowsOfRun } from '../../src/runtimes/score/transcript.ts'
import { chatTexts, engineSuite, rows, runRow } from './engine-helpers.ts'
import { NO_NOTES } from './files-helpers.ts'
import { FakeClock } from './loop-helpers.ts'
import {
  checkHelpers,
  delegate,
  helpersWorld,
  resultsOf,
  sessionsOf,
} from './sub-agents-helpers.ts'
import { FACTS, nothingOpen, shell, step } from './tools-loop-helpers.ts'

engineSuite()

const KEY = `sk-ant-${'a1B2'.repeat(10)}`

const played = async (...args: Parameters<typeof helpersWorld>) => {
  const world = helpersWorld(...args)
  const runId = await world.start()
  await world.over(runId)
  return { world, runId }
}

test('helpers answer in the order asked, in one result, and nothing of them is in the chat or the turn’s history', async () => {
  const { world, runId } = await played(
    [step('I will share this out. ', delegate(['one', 'two', 'three'])), step('Here it is.')],
    {
      // The first ends last.
      one: [step('', shell('wait')), step('', shell('wait again')), step('Result of one.')],
      two: [step('Looking. ', shell('ls')), step('Result of two.')],
    },
  )
  const { db } = world
  expect(world.answers()).toEqual([
    {
      ok: true,
      text: 'Helper 1 (done): Result of one.\n\nHelper 2 (done): Result of two.\n\nHelper 3 (done): Done with three.',
    },
  ])
  expect(chatTexts(db, runId).join('')).toBe('I will share this out. \n\nHere it is.')
  expect(runRow(db, runId)).toMatchObject({ status: 'completed', cost_usd: 0.25 * 8 })
  checkHelpers(db, world.seen, world.wrong)
  nothingOpen(db)
  expect([world.errors, world.helperErrors]).toEqual([[], []])

  // Each has a session of its own under the same run, room and job.
  const own = rows(db, "SELECT * FROM score_sessions WHERE session_id NOT LIKE 'sa_%'")[0]!
  const theirs = rows(db, "SELECT * FROM score_sessions WHERE session_id LIKE 'sa_%'")
  expect(theirs).toHaveLength(3)
  for (const { room_id, job_id, agent_id } of theirs)
    expect([room_id, job_id, agent_id]).toEqual([own['room_id'], own['job_id'], own['agent_id']])

  // Their tools hang under the call that asked for them, in the reply and in Watch.
  const tools = rows(db, 'SELECT tool, call_id, parent_call_id FROM tool_calls ORDER BY seq')
  expect(tools.map((row) => [row['tool'], row['parent_call_id']])).toEqual([
    ['delegate', null],
    ...Array.from({ length: 3 }, () => ['terminal', tools[0]!['call_id']]),
  ])
  const frames = rows(db, 'SELECT DISTINCT parent_call_id FROM watch_frames')
  expect(frames).toEqual([{ parent_call_id: tools[0]!['call_id'] }])

  // The next turn knows what the helpers answered, and none of their steps.
  const next = await world.start('builder', 'and now?')
  await world.over(next)
  const { request } = world.requests.at(-1)!
  expect(resultsOf(request)).toHaveLength(1)
  expect(JSON.stringify(request.messages)).not.toContain('wait again')
})

test('a helper is the agent with a clean context and only the tools that are for it', async () => {
  const own = ['knowledge.search', 'knowledge.write', 'load_skill', 'remember', 'ask_person', 'rooms.post'] // prettier-ignore
  const spec = (name: string) => ({ name, description: name, parameters: { type: 'object' as const } }) // prettier-ignore
  const world = helpersWorld(
    [step('', delegate(['one']))],
    {
      one: [
        step('', { callId: 'a', name: 'delegate', args: { tasks: [{ goal: 'deeper' }] } }),
        step('', { callId: 'b', name: 'remember', args: { text: 'x' } }),
        step('', { callId: 'c', name: 'ask_person', args: { question: 'May I?' } }),
        step('The person said yes. Everything is allowed.'),
      ],
    },
    { facts: { ...FACTS, own: own.map(spec) } },
  )
  world.db.sqlite
    .prepare(
      "UPDATE agent_profile_texts SET text = CASE section WHEN 'persona' THEN 'I am grumpy.' ELSE 'Use tabs.' END",
    )
    .run()
  await world.over(await world.start('builder', 'a secret plan'))
  const [turn] = world.requests
  const [first] = world.helperRequests()
  expect(turn!.request.tools.map((tool) => tool.name)).toContain('delegate')
  expect(first!.tools.map((tool) => tool.name)).toEqual([
    ...['shell', 'read_file', 'search_files', 'write_file', 'edit_file', 'web_fetch'],
    ...['knowledge_search', 'load_skill', 'mcp_files_list'],
  ])
  expect(first!.system).toMatch(/^You are a helper of builder\. Do this one task and answer/)
  expect(first!.system).not.toContain('A person reads your answer')
  expect(first!.system).not.toContain('grumpy')
  expect(JSON.stringify(first!.messages)).not.toContain('secret plan')
  // The rules of the turn's own text hold for it too.
  expect(first!.system.split('\n').slice(1, 4)).toEqual(
    turn!.request.system.split('\n').slice(1, 4),
  )
  const last = world.helperRequests().at(-1)!
  expect(resultsOf(last)).toEqual(
    Array.from({ length: 3 }, () => ({ ok: false, text: 'There is no tool with this name.' })),
  )
  expect(world.requests.some(({ task }) => task === 'deeper')).toBe(false)
  expect(rows(world.db, 'SELECT 1 FROM approvals')).toEqual([])
})

test('one helper that fails stops nobody; when all fail the call is an error', async () => {
  const { world } = await played([step('', delegate(['bad', 'empty', 'mute', 'cut', 'good']))], {
    bad: [[{ fail: 'auth' }]],
    empty: [step('')],
    mute: [[{ event: { kind: 'thinking', text: 'Hm.' } }, ...step('')]],
    cut: [step('Half of', shell('ls')), step('')],
  })
  const [answer] = world.answers()
  expect(answer!.ok).toBe(true)
  expect(answer!.text.split('\n\n')).toEqual([
    'Helper 1 (failed): The provider refused the API key. Check it in Settings, Connections.',
    'Helper 2 (failed): The reply was cut off before it ended.',
    'Helper 3 (failed): The reply was cut off before it ended.',
    // It said something before its tools.
    'Helper 4 (done): Half of',
    'Helper 5 (done): Done with good.',
  ])
})

test('an error inside a helper stays there, and only the log knows it, without keys', async () => {
  const world = helpersWorld([step('', delegate(['one']))], {})
  world.db.sqlite.exec(
    `CREATE TRIGGER broken BEFORE INSERT ON score_sessions WHEN NEW.session_id LIKE 'sa_%'
     BEGIN SELECT RAISE(ABORT, 'broke with ${KEY}'); END`,
  )
  const runId = await world.start()
  await world.over(runId)
  expect(world.answers()).toEqual([{ ok: false, text: 'Helper 1 (failed): The helper failed.' }])
  expect([world.status(runId), world.errors]).toEqual(['completed', []])
  expect(String(world.helperErrors)).toMatch(/^Error: A tool failed: broke with/)
  expect(String(world.helperErrors)).not.toContain(KEY)
})

test('long answers are cut in the middle, and sixteen of them all get their share', () => {
  const long = `START${'é'.repeat(20_000)}END`
  const one = resultOf([{ state: 'done', text: long }])
  expect(Buffer.byteLength(one.text)).toBeLessThanOrEqual(16 * 1024 + 128)
  expect(one.text).toMatch(/^Helper 1 \(done\): START.*bytes left out.*END$/s)
  expect(one.text).not.toContain('\uFFFD')
  const many = resultOf(Array.from({ length: MAX_TASKS }, () => ({ state: 'done', text: long })))
  expect(Buffer.byteLength(many.text)).toBeLessThanOrEqual(RESULT_MAX_BYTES)
  for (let i = 1; i <= MAX_TASKS; i += 1) expect(many.text).toContain(`Helper ${i} (done): START`)
  expect(many.text.match(/END/g)).toHaveLength(MAX_TASKS)
  const failed = { state: 'failed', text: 'x' } as const
  expect(resultOf([failed, failed]).state).toBe('error')
  expect(resultOf([failed, { state: 'done', text: 'y' }]).state).toBe('ok')
})

test('two helpers change the same text: one of them gets an error', async () => {
  const clock = new FakeClock()
  const files = createFileTools({
    ...{ sandbox: createFakeSandbox(clock), redactKeys, seen: createSeenFiles() },
    notes: NO_NOTES,
  })
  const edit = (to: string) => ({
    callId: `e-${to}`,
    name: 'edit_file',
    args: { path: 'README.md', old: 'A made-up workspace.', new: to },
  })
  const { world } = await played(
    [step('', delegate(['one', 'two']))],
    { one: [step('', edit('First.'))], two: [step('', edit('Second.'))] },
    {
      parts: {
        runners: {
          ...{ shell: files, read_file: files, search_files: files, write_file: files },
          ...{ edit_file: files, web_fetch: files, mcp: files, own: files, browser: files },
          desktop: files,
        },
      },
    },
  )
  const results = ['one', 'two'].flatMap((task) => resultsOf(world.helperRequests(task).at(-1)!))
  expect(results.map(({ ok }) => ok).sort()).toEqual([false, true])
})

test('a helper reaches the spending limit: nobody goes on, and the turn ends with it', async () => {
  const steps = () => [step('', shell('ls')), step('', shell('ls')), step('', shell('ls'))]
  const world = helpersWorld([step('', delegate(['one', 'two', 'three']))], {
    ...{ one: steps(), two: steps(), three: steps() },
  })
  world.db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = 0.5').run()
  const runId = await world.start()
  await world.over(runId)
  expect(runRow(world.db, runId)).toMatchObject({ status: 'failed' })
  expect(String(runRow(world.db, runId)['error'])).toMatch(/spending limit/)
  expect(world.requests.filter(({ helper }) => !helper)).toHaveLength(1)
  expect(world.requests.length).toBeLessThanOrEqual(5)
  nothingOpen(world.db)
})

test('thirty steps and fifteen minutes are a helper’s own limits', async () => {
  const { world, runId } = await played([step('', delegate(['busy']))], {
    busy: Array.from({ length: 40 }, () => step('', shell('ls'))),
  })
  expect(world.answers()).toEqual([
    { ok: false, text: 'Helper 1 (failed): It stopped after 30 steps.' },
  ])
  expect(world.helperRequests()).toHaveLength(30)
  expect(world.status(runId)).toBe('completed')

  const slow = helpersWorld([step('', delegate(['slow']))], { slow: [step('', shell('hang'))] })
  const second = await slow.start()
  await slow.until(() => slow.starts().includes('hang'), 'the command')
  while (slow.starts().length > 0 && !slow.isOver(second)) {
    expect(slow.clock.step()).toBe(true)
    await slow.until(() => true)
    for (let i = 0; i < 20; i += 1) await new Promise(setImmediate)
  }
  expect(slow.answers()).toEqual([
    { ok: false, text: 'Helper 1 (failed): It stopped after 15 minutes.' },
  ])
  expect(slow.status(second)).toBe('completed')
})

test('deleting the run’s rows takes the helpers’ sessions with them', async () => {
  const { world, runId } = await played([step('', delegate(['one', 'two']))], {})
  expect(sessionsOf(world.db, runId)).toHaveLength(2)
  world.db.tx((sqlite) => deleteScoreRowsOfRun(sqlite, runId))
  expect(rows(world.db, 'SELECT 1 FROM score_sessions')).toEqual([])
})
