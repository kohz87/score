import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createClaudeParser } from '../../src/runtimes/coding/claude.ts'
import { createCodexParser } from '../../src/runtimes/coding/codex.ts'
import { infoOf, LOST_ANSWER } from '../../src/runtimes/coding/outcome-info.ts'
import type { Attempt } from '../../src/runtimes/coding/service-types.ts'
import { isHarmless, kindName } from '../../src/runtimes/coding/unknown-record.ts'
import type { LineParser } from '../../src/runtimes/coding/types.ts'
import { verdictOf } from './coding-drivers-helpers.ts'

// Fixed bugs LW-t-1 to LW-t-4: a record of a kind Score didn't know cost the answer of a whole turn. The shapes marked "recorded" are
// those of Codex 0.170.0, with their words left out.

type Line = Record<string, unknown>
const read = (parser: LineParser, records: Line[]) => {
  const events = records.flatMap((record) => parser.parse(JSON.stringify(record)))
  const lost = parser.lossReason?.() ?? null
  return { events, lost, verdict: verdictOf(events), notes: parser.notes?.() }
}
const codex = (records: Line[]) => read(createCodexParser(), records)
const claude = (records: Line[]) => read(createClaudeParser(), records)

const item = (phase: string, id: string, type: string, more: Line = {}): Line => ({
  ...{ type: `item.${phase}`, item: { id, type, ...more } },
})
const said = (id: string, text: string) => item('completed', id, 'agent_message', { text })
const thread = { type: 'thread.started', thread_id: 't' }
const began = { type: 'turn.started' }
const done = { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }
const notice = (id: string, message = 'A setting is out of date.') =>
  item('completed', id, 'error', { message })
const result = { type: 'result', subtype: 'success', is_error: false, result: 'Done.' }

test('recorded: notices of Codex before the turn and beside the answer cost nothing', () => {
  const { lost, verdict, notes } = codex([
    ...[thread, notice('item_0'), notice('item_1'), began, said('item_2', 'Done.')],
    ...[notice('item_3'), done],
  ])
  expect(lost).toBeNull()
  expect(verdict).toMatchObject({ eligible: true, reply: 'Done.' })
  expect(notes).toEqual({ person: [], log: ['Codex notes: A setting is out of date.'] })
})

test('a notice that gets one more field which only says something stays one', () => {
  const levels = [{ level: 'warning' }, { severity: 'warning' }]
  for (const more of [{ details: null }, { title: 'A setting' }, ...levels]) {
    const { lost, notes } = codex([
      ...[item('completed', 'n', 'error', { message: 'x', ...more }), said('m', 'Done.'), done],
    ])
    expect(lost).toBeNull()
    expect(notes!.log).toEqual(['Codex notes: x'])
  }
})

test('another model than the one asked for is told to the person, without a key in it', () => {
  const { lost, notes } = codex([
    notice('item_0', `model rerouted: a -> b (api_key=${'k'.repeat(40)})`),
    ...[said('item_1', 'Done.'), done],
  ])
  expect(lost).toBeNull()
  expect(notes!.person).toHaveLength(1)
  expect(notes!.person[0]).toContain('model rerouted')
  expect(notes!.person[0]).not.toContain('kkkk')
})

test('a notice in another shape, one that begins, and one after the end still cost the answer', () => {
  for (const odd of [
    item('completed', 'n', 'error', { message: 7 }),
    item('completed', 'n', 'error', { message: 'x', code: 'output_lost' }),
    item('completed', 'n', 'error', { message: 'x', severity: 'fatal' }),
    item('completed', 'n', 'error', { message: 'x', details: { command: 'rm x' } }),
    item('started', 'n', 'error', { message: 'x' }),
  ])
    expect(codex([odd, said('m', 'Done.'), done]).lost, JSON.stringify(odd)).not.toBeNull()
  expect(codex([said('m', 'Done.'), done, notice('n')]).lost).not.toBeNull()
  // The record of that name is the failure itself.
  const failure = { type: 'error', message: 'A setting is out of date.' }
  expect(codex([failure, said('m', 'Done.'), done]).lost).not.toBeNull()
})

test('recorded: what Codex does with its sub-agents is a step, also one that failed', () => {
  const call = (phase: string, status: string, agents = {}) =>
    item(phase, 'item_1', 'collab_tool_call', {
      ...{ tool: 'wait', sender_thread_id: 't', receiver_thread_ids: [], prompt: null },
      ...{ agents_states: agents, status },
    })
  const one = (status: unknown) => ({ s: { status, message: null } })
  for (const [status, ok, agents] of [
    ['completed', true, one('completed')],
    ['completed', true, one('running')],
    ...['failed', 'errored', 'interrupted', 'declined', 'new'].map(
      (bad) => [bad, false, {}] as const,
    ),
    ...['errored', 'interrupted', 'not_found', 7].map(
      (bad) => ['completed', false, one(bad)] as const,
    ),
  ] as const) {
    const { events, lost, verdict } = codex([
      ...[
        said('item_0', 'I ask.'),
        call('started', 'in_progress'),
        call('completed', status, agents),
      ],
      ...[said('item_2', 'Done.'), done],
    ])
    expect(lost).toBeNull()
    expect(verdict).toMatchObject({ eligible: true, reply: 'Done.' })
    expect(events.filter(({ kind }) => kind.startsWith('tool'))).toMatchObject([
      { kind: 'tool_start', callId: 'item_1', tool: 'subagents.wait' },
      { kind: 'tool_end', callId: 'item_1', ok },
    ])
  }
  // Without a word about its agents.
  expect(codex([item('completed', 'c', 'collab_tool_call', { tool: 'wait' }), said('m', 'Done.'), done]).lost).toBeNull() // prettier-ignore
  expect(codex([item('completed', 'c', 'collab_tool_call'), said('m', 'Done.'), done]).lost).not.toBeNull() // prettier-ignore
})

test('a command that was refused is a step that failed', () => {
  const refused = { command: 'rm x', aggregated_output: '', exit_code: null, status: 'declined' }
  const { events } = codex([item('completed', 'c', 'command_execution', refused)])
  expect(events.at(-1)).toMatchObject({ kind: 'tool_end', ok: false })
})

const newKind = fc.constantFrom('hologram', 'plan_view', 'memory.note', 'context_summary')
const plain = fc.oneof(fc.string(), fc.integer(), fc.constant(null))
const SAYS = ['message', 'text', 'title', 'summary', 'details', 'timestamp', 'created_at', 'uuid']
/** Only fields that say something. */
const harmless = fc.dictionary(fc.constantFrom(...SAYS), plain)
const RECOGNISED = new Set([...SAYS, 'id', 'session_id', 'time', 'started_at', 'updated_at', 'completed_at', 'ended_at', 'level', 'severity', 'status', 'type']) // prettier-ignore
/** Any other field, whatever stands in it; and one of those with more in it than words. */
const telling: fc.Arbitrary<Line> = fc.oneof(
  fc
    .tuple(fc.string({ minLength: 1 }), fc.jsonValue())
    .filter(([key]) => !RECOGNISED.has(key) && key !== '__proto__')
    .map(([key, value]) => ({ [key]: value })),
  fc
    .tuple(fc.constantFrom(...SAYS), fc.oneof(fc.boolean(), fc.array(fc.string()), fc.object()))
    .map(([key, value]) => ({ [key]: value })),
  // Found in the review: each of these once passed.
  fc.constantFrom<Line>(
    ...[{ success: false }, { ok: false }, { approved: false }, { allowed: false }],
    ...[{ truncated: true }, { incomplete: true }, { partial: true, remaining: 12 }, { code: 1 }],
    ...[{ reason: 'max_output_tokens' }, { result: 'denied' }, { decision: 'denied' }],
    ...[{ verdict: 'rejected' }, { review: 'refused by policy' }, { shell: 'rm -rf x' }],
    ...[{ script: 'rm -rf x' }, { sql: 'drop' }, { url: 'http://x' }, { deleted: ['a.ts'] }],
    ...[{ target: 'src/a.ts', operation: 'delete' }, { created: ['a.ts'] }, { filename: 'a.ts' }],
    ...[{ level: 'error' }, { severity: 'error' }, { status: 'failed' }, { status: 'declined' }],
    ...[{ status: 'in_progress' }, { status: 'new' }, { status: 7 }, { exitCode: 1 }],
  ),
)

test('an item of a new kind that ended, with the answer after it, costs nothing and is named', () => {
  fc.assert(
    fc.property(newKind, harmless, fc.boolean(), fc.nat({ max: 3 }), (type, more, starts, at) => {
      const strange = [
        ...(starts ? [item('started', 'u', type, { ...more, status: 'in_progress' })] : []),
        item('completed', 'u', type, more),
      ]
      const records = [thread, began, said('a', 'I look.')]
      records.splice(at, 0, ...strange)
      const { lost, verdict, notes } = codex([...records, said('m', 'Done.'), done])
      expect(lost).toBeNull()
      expect(verdict).toMatchObject({ eligible: true, reply: 'Done.' })
      expect(notes!.person).toEqual([`Codex sent a kind of note Score doesn’t know: ${type}.`])
    }),
  )
})

test('one that may hide something, never ended, or has no answer after it costs the answer', () => {
  fc.assert(
    fc.property(newKind, harmless, telling, (type, more, hides) => {
      const answer = said('m', 'Done.')
      const plain = item('completed', 'u', type, more)
      const lost = (records: Line[]) => {
        const { lost: why, verdict } = codex(records)
        return (
          why !== null && (verdict === undefined || !verdict.eligible || records.at(-1) !== done)
        )
      }
      expect(lost([item('completed', 'u', type, { ...more, ...hides }), answer, done])).toBe(true)
      expect(lost([item('started', 'u', type, more), answer, done])).toBe(true)
      expect(lost([answer, plain, done])).toBe(true)
      expect(lost([answer, done, plain])).toBe(true)
      // What decides stays as strict as it was.
      expect(codex([plain, answer]).verdict).toBeUndefined()
      expect(codex([plain, done]).verdict?.eligible).toBe(false)
      const failed = { type: 'turn.failed', error: { message: 'x' } }
      expect(codex([plain, answer, failed]).verdict?.eligible).toBe(false)
      // A record that is no item can be another way to end.
      expect(codex([{ type: 'hologram', ...more }, answer, done]).lost).not.toBeNull()
    }),
  )
})

test('Claude Code: a new kind of record or block before the result costs nothing and is named', () => {
  const shapes = fc.constantFrom<(type: string, more: Line) => [string, Line]>(
    (type, more) => [type, { ...more, type }],
    (type, more) => [type, { type: 'assistant', message: { content: [{ ...more, type }] } }],
  )
  fc.assert(
    fc.property(newKind, harmless, telling, shapes, (type, more, hides, shape) => {
      const [name, plain] = shape(type, more)
      const { lost, verdict, notes } = claude([plain, plain, result])
      expect(lost).toBeNull()
      expect(verdict).toMatchObject({ eligible: true, reply: 'Done.' })
      expect(notes!.person).toEqual([
        `Claude Code sent a kind of note Score doesn’t know: ${name}.`,
      ])
      expect(claude([result, plain]).lost).not.toBeNull()
      // Where Claude Code tells of failures a new kind is looked at first, as before.
      expect(claude([{ ...more, type: 'system', subtype: type }, result]).lost).not.toBeNull()
      expect(claude([shape(type, { ...more, ...hides })[1], result]).lost).not.toBeNull()
    }),
  )
})

test('a kind whose name tells of something done, of a result or of a bad end is never only new', () => {
  for (const type of [
    ...['shell_call', 'code_execution', 'output_truncated', 'computer_use', 'image_generation'],
    ...['guardian_review', 'sub_agent', 'max_tokens_reached', 'apply_patch', 'file_deletion'],
    ...['sandbox_denied', 'output_error', 'turn_aborted', 'toolCall', 'permission_request'],
    ...['fileEdit', 'final_answer', 'stream_lost', 'Ausführung', '', ' ', '_'],
  ]) {
    expect(isHarmless({ type }), type).toBe(false)
    expect(
      codex([item('completed', 'u', type), said('m', 'Done.'), done]).lost,
      type,
    ).not.toBeNull()
  }
  for (const type of ['hologram', 'profile', 'text_block', 'context_compaction'])
    expect(isHarmless({ type, ...{ text: 'a failed command' } }), type).toBe(true)
})

test('a field that isn’t on the list costs it, and nothing makes the check throw', () => {
  fc.assert(
    fc.property(newKind, harmless, telling, fc.boolean(), (type, more, odd, over) => {
      expect(isHarmless({ ...more, type }, over)).toBe(true)
      const isUnderWay = odd['status'] === 'in_progress' && !over
      expect(isHarmless({ ...more, ...odd, type }, over)).toBe(isUnderWay)
    }),
  )
})

test('a level or a severity passes up to a warning, and costs it when it names an error or worse', () => {
  for (const key of ['level', 'severity']) {
    for (const mild of ['info', 'notice', 'warning', 'Warning', null])
      expect(isHarmless({ type: 'hologram', [key]: mild }), `${key} ${mild}`).toBe(true)
    for (const bad of ['error', 'ERROR', 'fatal', 'critical', 'severe', 'new', '', 3, true]) {
      expect(isHarmless({ type: 'hologram', [key]: bad }), `${key} ${bad}`).toBe(false)
      const strange = item('completed', 'u', 'hologram', { text: 'x', [key]: bad })
      expect(codex([strange, said('m', 'Done.'), done]).lost).not.toBeNull()
    }
  }
  // The milder of the two doesn't hide the other.
  expect(isHarmless({ type: 'hologram', ...{ level: 'info', severity: 'critical' } })).toBe(false)
})

test('Claude Code: its own line about its calls is known, and tells the person nothing', () => {
  const summary = { type: 'tool_use_summary', summary: 'Read 3 files', preceding_tool_use_ids: ['a'], uuid: 'u' } // prettier-ignore
  const { lost, verdict, notes } = claude([summary, result])
  expect(lost).toBeNull()
  expect(verdict).toMatchObject({ eligible: true })
  expect(notes!.person).toEqual([])
})

test('the name of a kind is short and holds nothing but a name', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 200, unit: 'binary' }), (type) => {
      expect(kindName(type)).toMatch(/^[A-Za-z0-9_./ -]{1,48}$/)
    }),
  )
})

const WHY = 'Codex sent a record Score could not validate (hologram)'
test('only a turn that told of its own proper end, with exit 0, has lost nothing but its answer', () => {
  const good: Partial<Attempt> = {
    ...{ complete: true, reasons: [], exitCode: 0, signal: null, groupGone: true },
    ...{ refusal: null, spawnError: null },
  }
  const ended = (over: {
    outcome?: Partial<Attempt>
    result?: boolean
    reason?: string | null
    stderr?: string
  }) =>
    // prettier-ignore
    infoOf({
      outcome: { ...good, ...over.outcome } as Attempt,
      result: over.result === false ? undefined : { kind: 'result', ok: true },
      ...{ text: '', stderr: over.stderr ?? '', label: 'Codex', costKind: 'unknown' },
      verdict: { eligible: false, reply: null, reason: over.reason === undefined ? WHY : over.reason },
    }).error!
  expect(LOST_ANSWER.exec(ended({}))?.[1]).toBe(WHY)
  const forged = `x: ${ended({})}`
  for (const other of [
    { outcome: { exitCode: 1 } },
    { outcome: { exitCode: null } },
    { outcome: { signal: 'SIGKILL' } },
    { outcome: { groupGone: false } },
    { result: false },
    { result: false, reason: null, stderr: 'thread panicked: disk full' },
    { reason: null, stderr: 'You hit your weekly limit' },
    { reason: 'Codex reported an error that Score could not rule out' },
    { outcome: { exitCode: 1 }, reason: null, stderr: forged },
  ])
    expect(LOST_ANSWER.test(ended(other)), JSON.stringify(other)).toBe(false)
})
