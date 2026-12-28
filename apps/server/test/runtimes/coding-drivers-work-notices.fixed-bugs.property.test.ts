import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createClaudeParser } from '../../src/runtimes/coding/claude.ts'

// Fixed bugs LW1-1 to LW1-4: four records of ordinary work made the answer count as incomplete. The recordings of the
// real program are in coding-long-work-recordings.test.ts; here is what may vary around them, and what still counts.

type Line = Record<string, unknown>
const success = { type: 'result', subtype: 'success', is_error: false, result: 'Done.' }
const run = (records: Line[]) => {
  const parser = createClaudeParser()
  const events = records.flatMap((record) => parser.parse(JSON.stringify(record)))
  return { events, lost: parser.lossReason?.() ?? null }
}

const system = (subtype: string, more: Line): Line => ({ type: 'system', subtype, ...more })
/** The reviewer of /code-review: a task that no tool call began. */
const own = (id: string) => ({
  started: system('task_started', { task_id: id, description: '/code-review' }),
  progress: system('task_progress', {
    ...{ task_id: id, usage: { total_tokens: 5, tool_uses: 1, duration_ms: 9 } },
  }),
  updated: system('task_updated', { task_id: id, patch: { status: 'completed' } }),
  ended: system('task_notification', { task_id: id, status: 'completed' }),
})
const lateHook = system('informational', {
  ...{ tag: 'hook_no_verdict', content: 'A hook was late.' },
  hook_no_verdict: { hook_event: 'PreToolUse', tool_use_id: 'toolu_1', timed_out: true },
})
const alive = {
  ...{ type: 'tool_progress', tool_use_id: 'toolu_1-heartbeat-0', tool_name: 'Bash' },
  ...{ parent_tool_use_id: 'toolu_1', elapsed_time_seconds: 30, heartbeat: true },
}
const commit = system('vcs_state_changed', { kind: 'commit', branch: 'main', cwd: '/work' })
const text = { type: 'assistant', message: { content: [{ type: 'text', text: 'Working.' }] } }

const { started, progress, updated, ended } = own('t1')
const single = { lateHook, alive, commit, started }

test('in any number and order before the result they cost nothing and show nothing', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(lateHook, alive, commit, text, progress, updated, ended), {
        maxLength: 20,
      }),
      (records) => {
        const { events, lost } = run([started, ...records, success])
        expect(lost).toBeNull()
        const said = records.filter((record) => record === text).length
        expect(events.map(({ kind }) => kind)).toEqual([
          ...Array.from({ length: said }, () => 'text'),
          'result',
        ])
        expect(events.at(-1)).toMatchObject({ verdict: { eligible: true, reply: 'Done.' } })
      },
    ),
  )
})

test('one that reports an error, or comes after the result, still counts as loss', () => {
  for (const [name, record] of Object.entries(single)) {
    expect(run([record, success]).lost, name).toBeNull()
    expect(run([{ ...record, is_error: true }, success]).lost, name).not.toBeNull()
    expect(run([success, record]).lost, name).not.toBeNull()
  }
})

test('one in another shape still counts as loss', () => {
  const others: [string, Line][] = [
    ['another word of the program', { ...lateHook, tag: 'something_else' }],
    ['a late hook without its facts', { ...lateHook, hook_no_verdict: undefined }],
    ['a sign of life of no call', { ...alive, tool_use_id: '' }],
    ['a sign of life without a time', { ...alive, elapsed_time_seconds: 'long' }],
    ['a change without a kind', { ...commit, kind: undefined }],
    ['a task with an empty call', { ...started, tool_use_id: '' }],
    ['a task without a name', { ...started, description: undefined }],
  ]
  for (const [name, record] of others) expect(run([record, success]).lost, name).not.toBeNull()
})

test('news of a task that never began still counts as loss, also beside one that did', () => {
  const ghost = own('ghost')
  for (const record of [ghost.progress, ghost.updated, ghost.ended]) {
    expect(run([record, success]).lost).not.toBeNull()
    expect(run([started, record, success]).lost).not.toBeNull()
  }
})
