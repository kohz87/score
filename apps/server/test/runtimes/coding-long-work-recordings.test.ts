import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { createClaudeParser } from '../../src/runtimes/coding/claude.ts'
import { FIXTURES } from './coding-fixtures.ts'

// LW-1: what the real Claude Code 2.1.358 sent with its input kept open and background commands on, and what today's
// parser makes of it. Part 2 of the long work changes the parser: the first table then changes with it, the facts stay.

type Record_ = Record<string, unknown>
const FOLDER = `${FIXTURES}long-work/`
const names = readdirSync(FOLDER).map((file) => file.replace('.jsonl', ''))
/** Every line in its order; `_sent` is what the host wrote. */
const all = (name: string): Record_[] =>
  readFileSync(`${FOLDER}${name}.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => JSON.parse(line) as Record_)
const received = (name: string) => all(name).filter((record) => !('_sent' in record))

/** Only sent because the trial's host asked for the state, or answered questions itself. Score does neither today. */
const OPTED_IN = /^(?:session_state_changed|command_lifecycle|control_request|control_response)$/
const parsed = (records: Record_[]) => {
  const parser = createClaudeParser('/work')
  const events = records.flatMap((record) => parser.parse(JSON.stringify(record)))
  const results = events.filter((event) => event.kind === 'result')
  return { events, results, loss: parser.lossReason?.() ?? null }
}
const kindOf = ({ type, subtype }: Record_) => (type === 'system' ? String(subtype) : String(type))

const LATE = 'Claude Code sent a system record that Score could not rule out as a failure'
test.each([
  // The first answer is taken for the whole run, and what came after it for a contradiction.
  ['background', `${LATE} (system/task_updated, after the result)`, 'started.'],
  ['long-background', `${LATE} (system/task_updated, after the result)`, 'started.'],
  ['message', 'Claude Code reported activity after its result', /PINEAPPLE$/],
  ['stop', `${LATE} (system/task_updated, after the result)`, 'started.'],
  [
    'subagents',
    `${LATE} (system/thinking_tokens, after the result)`,
    /background agent is still running/,
  ],
  // An empty result comes before the real one when a session goes on that was killed with a command open.
  ['resumed', 'Claude Code reported activity after its result', null],
  // Its reviewer is a task that no tool call began.
  ['review', `${LATE} (system/task_started)`, /^sum\.js:2/],
  // Every 30 seconds of a command in front it says that it is still there.
  ['long-front', 'Claude Code sent a record Score could not validate', 'finished front12'],
  // A check of the project that gave no answer in time.
  ['broken-hooks', `${LATE} (system/informational)`, 'done'],
  ['exact-rule', `${LATE} (system/informational)`, 'done.'],
  // One result each: nothing is lost.
  ['asks', null, 'done.'],
  ['steps', null, 'Branch: job-two; word to remember: maple.'],
  ['side-by-side', null, 'all done.'],
  ['worktrees', null, 'all done.'],
  // A commit has a record of its own.
  ['worktree-base', `${LATE} (system/vcs_state_changed)`, 'all done.'],
  ['worktrees-background', 'Claude Code reported activity after its result', 'all done.'],
])('today: the parser on "%s"', (name, loss, reply) => {
  const { results, ...rest } = parsed(received(name).filter((one) => !OPTED_IN.test(kindOf(one))))
  expect(rest.loss).toBe(loss)
  expect(results).toHaveLength(1)
  const said = results[0]!.verdict?.reply ?? null
  if (reply instanceof RegExp) expect(said).toMatch(reply)
  else expect(said).toBe(reply)
})

test('today: each command at the start of a message as a run of its own', () => {
  const runs: { text: string; records: Record_[] }[] = []
  for (const record of all('commands')) {
    const sent = record._sent as Record_ | undefined
    if (sent?.type === 'user')
      runs.push({ text: String((sent.message as Record_).content), records: [] })
    else if (!sent && !OPTED_IN.test(kindOf(record))) runs.at(-1)?.records.push(record)
  }
  const made = runs.map(({ text, records }) => {
    const { results, loss } = parsed(records)
    return [text.split(' ')[0], results.length, results[0]?.verdict?.eligible, loss]
  })
  expect(made).toEqual([
    ['/context', 1, true, null],
    ['/nonesuch', 1, true, null],
    ['/trial-skill', 1, true, null],
    ['/goal', 1, true, null],
    ['/code-review', 1, true, `${LATE} (system/task_started)`],
    // Its result has no words.
    ['/compact', 1, false, null],
  ])
})

test('today: the state of the session, once asked for, is loss in every run', () => {
  for (const name of names)
    expect(parsed(received(name)).loss, name).toContain('system/session_state_changed')
})

test('today: a command shows as a sub-agent, in the background and after some seconds in front', () => {
  for (const [name, calls] of [
    ['background', ['toolu_1']],
    ['message', ['toolu_1', 'toolu_1']],
  ] as const) {
    const { events } = parsed(received(name))
    const subs = events.filter((event) => event.kind === 'subagent')
    expect(subs.map((event) => event.callId)).toEqual(calls)
    expect(events).toContainEqual(expect.objectContaining({ tool: 'Bash', callId: 'toolu_1' }))
  }
  // What tells them apart is there and not read.
  const types = (name: string) =>
    new Set(
      received(name).flatMap((one) => (one.subtype === 'task_started' ? [one.task_type] : [])),
    )
  expect(types('background')).toEqual(new Set(['local_bash']))
  expect(types('subagents')).toEqual(new Set(['local_agent']))
})

/** Places where a rule says "ended" although an answer still comes without a new message of the host. */
function tooEarly(name: string, ended: (seen: Seen) => boolean): string[] {
  const records = all(name)
  const seen: Seen = { state: '', tasks: 0, results: 0 }
  return records.flatMap((record, at) => {
    if (record.subtype === 'session_state_changed') seen.state = String(record.state)
    if (record.subtype === 'background_tasks_changed') seen.tasks = (record.tasks as []).length
    if (record.type === 'result') seen.results += 1
    if (seen.results === 0 || !ended(seen)) return []
    const rest = records.slice(at + 1)
    const next = rest.findIndex((one) => (one._sent as Record_ | undefined)?.type === 'user')
    const more = (next < 0 ? rest : rest.slice(0, next)).some((one) => one.type === 'result')
    // A message that already waits is known to the host: it isn't what this looks for.
    return more && !waits(records.slice(0, at + 1)) ? [kindOf(record)] : []
  })
}
interface Seen {
  state: string
  tasks: number
  results: number
}
function waits(before: Record_[]): boolean {
  const done = new Set(
    before.flatMap((one) =>
      one.type === 'command_lifecycle' && /^(?:completed|cancelled)$/.test(String(one.state))
        ? [one.command_uuid]
        : [],
    ),
  )
  return before.some(({ _sent }) => {
    const sent = _sent as Record_ | undefined
    return sent?.type === 'user' && !done.has(sent.uuid)
  })
}

test('the end: a result without open tasks is too early, "idle" without open tasks almost never', () => {
  // The sub-agent had ended before the first answer, and its news still waited.
  expect(tooEarly('subagents', ({ tasks }) => tasks === 0)).toContain('command_lifecycle')
  // "idle" also comes while a command runs in the background.
  expect(tooEarly('background', ({ state }) => state === 'idle')).toContain('session_state_changed')
  // Together they are wrong only between a command's end and the turn that tells of it (5 ms in the recording). So the
  // host closes the input then and reads on until the program ends.
  const gaps = names.map((name) => [
    name,
    tooEarly(name, ({ state, tasks }) => state === 'idle' && tasks === 0),
  ])
  expect(Object.fromEntries(gaps.filter(([, found]) => found!.length > 0))).toEqual({
    background: ['background_tasks_changed'],
    'long-background': ['background_tasks_changed'],
  })
  // Every run ends idle, with its input closed and nothing after that.
  for (const name of names) {
    expect(all(name).at(-1), name).toEqual({ _sent: 'end of input' })
    expect(received(name).findLast((one) => one.subtype === 'session_state_changed')?.state).toBe(
      'idle',
    )
  }
})

test('a result says what began its turn: a message has no origin, the end of a task has one', () => {
  const origins = (name: string) =>
    received(name).flatMap((one) =>
      one.type === 'result' ? [(one.origin as Record_ | undefined)?.kind ?? null] : [],
    )
  expect(origins('background')).toEqual([null, 'task-notification'])
  expect(origins('subagents')).toEqual([null, 'task-notification'])
  expect(origins('resumed')).toEqual(['task-notification', null])
  expect(origins('message')).toEqual([null, null])
})

test('a hook that asks is told apart from an ordinary question, in sub-agents too', () => {
  const asked = (name: string): (Record_ & { command: string })[] =>
    received(name).flatMap((one) => {
      const request = one.request as Record_ | undefined
      if (request?.subtype !== 'can_use_tool') return []
      return [{ ...request, command: (request.input as { command: string }).command }]
    })
  const questions = [...asked('asks'), ...asked('subagents')]
  expect(questions).toHaveLength(16)
  for (const { command, ...question } of questions)
    expect(question.decision_reason_type, command).toBe(
      command.includes('hook-ask')
        ? 'hook'
        : command.includes('ask-rule')
          ? 'rule'
          : command.includes('&&')
            ? 'subcommandResults'
            : 'other',
    )
  expect(asked('subagents').every((question) => 'agent_id' in question)).toBe(true)
  // Nobody was asked about what a hook forbids, and it never ran.
  expect(questions.filter(({ command }) => command.includes('hook-deny'))).toEqual([])
  expect(JSON.stringify([...received('asks'), ...received('subagents')])).not.toContain(
    'ran hook-deny',
  )
})

const agentsOf = (name: string) =>
  received(name).filter((one) => one.subtype === 'task_started' && one.task_type === 'local_agent')

test('sub-agents side by side: each has a name, a number, a state and an end', () => {
  for (const name of ['side-by-side', 'worktrees', 'worktrees-background']) {
    const records = received(name)
    const at = (subtype: string, id: unknown) =>
      records.findIndex((one) => one.subtype === subtype && one.task_id === id)
    const agents = agentsOf(name)
    expect(agents.slice(0, 2).map(({ description }) => description)).toEqual([
      'Worker A',
      'Worker B',
    ])
    // Both were open at the same time: the later start comes before the earlier end.
    const ids = agents.map(({ task_id }) => task_id)
    expect(Math.max(...ids.map((id) => at('task_started', id)))).toBeLessThan(
      Math.min(...ids.map((id) => at('task_notification', id))),
    )
    for (const { task_id, tool_use_id } of agents) {
      expect(records[at('task_progress', task_id)]).toMatchObject({ last_tool_name: 'Bash' })
      expect(records[at('task_updated', task_id)]?.patch).toMatchObject({ status: 'completed' })
      expect(records[at('task_notification', task_id)]).toMatchObject({
        ...{ status: 'completed', tool_use_id },
      })
      // Its own messages name the call that began it.
      expect(records.some((one) => one.parent_tool_use_id === tool_use_id)).toBe(true)
    }
    // A command inside a sub-agent is a task too and names its sub-agent.
    const inside = records.filter(
      (one) => one.subtype === 'task_started' && one.task_type === 'local_bash',
    )
    expect(new Set(inside.map((one) => one.parent_task_id))).toEqual(new Set(ids.slice(0, 2)))
    // Hooks and questions: both are asked for by number, what the project forbids never ran.
    const asking = records.flatMap((one) =>
      one.type === 'control_request' ? [one.request as Record_] : [],
    )
    expect(asking.map((one) => one.decision_reason_type).sort()).toEqual([
      ...['hook', 'hook', 'other', 'other'],
    ])
    expect(new Set(asking.map((one) => one.agent_id))).toEqual(new Set(ids.slice(0, 2)))
    expect(JSON.stringify(records)).toContain('The project forbids this.')
    expect(JSON.stringify(records)).not.toContain('ran hook-deny')
  }
})

test('a sub-agent in a worktree: the folder is told in front only when something changed', () => {
  const told = (name: string) =>
    received(name).flatMap((one) => {
      const answer = one.tool_use_result as Record_ | undefined
      return one.type === 'user' && !one.parent_tool_use_id && answer?.agentId
        ? [[answer.agentId, answer.worktreePath, answer.worktreeBranch]]
        : []
    })
  const kept = (id: unknown) => [
    id,
    `/work/.claude/worktrees/agent-${String(id)}`,
    `worktree-agent-${String(id)}`,
  ]
  const [a, b, looker] = agentsOf('worktrees').map(({ task_id }) => task_id)
  // The one that only looked: its folder was removed at once.
  expect(told('worktrees')).toEqual([[looker, undefined, undefined], kept(a), kept(b)])
  // In the background no record of the main conversation names it; the number of the task does.
  const back = agentsOf('worktrees-background').map(({ task_id }) => task_id)
  expect(told('worktrees-background')).toEqual(back.map((id) => [id, undefined, undefined]))
  expect(JSON.stringify(received('worktrees-background'))).toContain(kept(back[0])[1])
})

test('a worktree of a sub-agent begins at the remote’s main branch, not at the branch of the job', () => {
  // The project stood on job-two, whose last commit is "Only the one check"; main of the remote ends with "Start".
  const texts = received('worktree-base').flatMap((one) => {
    const content = (one.message as Record_ | undefined)?.content
    return Array.isArray(content)
      ? (content as Record_[]).flatMap((block) =>
          block.type === 'tool_result' && one.parent_tool_use_id ? [String(block.content)] : [],
        )
      : []
  })
  expect(texts[0]).toBe('Start')
  expect(texts.at(-1)).toMatch(/^\w+ yes c\n\w+ Start$/)
  expect(JSON.stringify(received('worktrees'))).toContain('Only the one check')
  // A commit is told of with its branch.
  expect(received('worktree-base')).toContainEqual(
    expect.objectContaining({ subtype: 'vcs_state_changed', kind: 'commit' }),
  )
})

/** Each command with whether it ran, as the program told the model. */
function ran(name: string): Record<string, boolean> {
  const blocks = received(name).flatMap((one) => {
    const content = (one.message as Record_ | undefined)?.content
    return Array.isArray(content) ? (content as Record_[]) : []
  })
  return Object.fromEntries(
    blocks
      .filter(({ type }) => type === 'tool_use')
      .map(({ id, input }) => [
        (input as { command: string }).command,
        blocks.find((block) => block.tool_use_id === id)?.is_error !== true,
      ]),
  )
}

test('a check that crashes, is late or is missing lets a command through, unless it says "block"', () => {
  const says = Object.entries(ran('broken-hooks')).map(([command, it]) => [
    command.split(' ')[2],
    it,
  ])
  expect(Object.fromEntries(says)).toEqual({
    ...{ 'crash-open': true, 'slow-open': true, 'missing-open': true },
    ...{ 'crash-block': false, 'slow-block': false, 'missing-block': false },
  })
  // Only the late one is told of; the other two pass in silence.
  const told = received('broken-hooks').filter((one) => one.subtype === 'informational')
  expect(told).toEqual([expect.objectContaining({ tag: 'hook_no_verdict' })])
})

test('the program’s own rule for exactly one command lets other texts and another folder through', () => {
  // The rule was `Bash(node tool.mjs exact)`; the person said no to every question.
  expect(ran('exact-rule')).toEqual({
    'node tool.mjs exact more': false,
    'node tool.mjs exact && node tool.mjs other': false,
    'node tool.mjs exact\nnode tool.mjs other': false,
    'FOO=1 node tool.mjs exact': false,
    'NODE_OPTIONS=--no-warnings node tool.mjs exact': false,
    'node  tool.mjs exact': false,
    'node "tool.mjs" exact': false,
    // Refused by a late check of the trial, so this says nothing of the rule.
    'node tool.mjs exact $(node tool.mjs other)': false,
    'NODE_ENV=test node tool.mjs exact': true,
    'cd sub && node tool.mjs exact': true,
    'timeout 5 node tool.mjs exact': true,
    'node tool.mjs exact > out.txt': true,
    'node tool.mjs exact | cat': true,
    'node tool.mjs exact # words': true,
  })
})

test('a step list is made of three tools, each step with a number and a state', () => {
  const uses = received('steps').flatMap((one) =>
    one.type === 'assistant'
      ? ((one.message as Record_).content as Record_[]).filter((block) => block.type === 'tool_use')
      : [],
  )
  const of = (tool: string) => uses.filter(({ name }) => name === tool).map(({ input }) => input)
  expect(of('TaskCreate')).toHaveLength(3)
  expect(of('TaskUpdate')).toEqual(
    ['1', '2', '3'].flatMap((taskId) => [
      { taskId, status: 'in_progress' },
      { taskId, status: 'completed' },
    ]),
  )
})

test('the recordings hold nothing of the computer or the account they were made with', () => {
  for (const name of names) {
    const text = readFileSync(`${FOLDER}${name}.jsonl`, 'utf8')
    expect(text, name).not.toMatch(
      /\/home\/|\/run\/user|claude-\d{3,}|scratchpad|[\w.]+@[\w-]+\.\w/,
    )
    expect(text, name).not.toMatch(/\b(?:toolu|msg|req)_\w{8,}/)
    for (const [id] of text.matchAll(/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/g))
      expect(id, name).toMatch(/^00000000-0000-4000-8000-0000000/)
    for (const [day] of text.matchAll(/\d{4}-\d\d-\d\dT/g)) expect(day, name).toBe('2026-01-01T')
  }
})
