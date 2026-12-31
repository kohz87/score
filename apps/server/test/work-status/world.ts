import { ChatWorkSchema, HomeWorkSchema, type ChatWork } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach } from 'vitest'
import { migrate } from '../../src/db/index.ts'
import { chatWork } from '../../src/domain/work-status/chat.ts'
import { homeWork } from '../../src/domain/work-status/home.ts'
import { beforeOf, saveList } from '../../src/domain/work-status/lists.ts'
import { StepList, type Said } from '../../src/domain/work-status/step-list.ts'
import { migrationDir, open, type Row } from '../db-helpers.ts'

// Chats, turns, lists and goals as rows of the real tables, and the two reads of them (decision 260).

export const time = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1_000).toISOString()
export const NOW = time(90_000)
export let sqlite: DatabaseSync
/** A row of the real table; what the test doesn't say is filled in. */
export function put(table: string, row: Row): void {
  const full: Row = { ...row }
  for (const { name, type, notnull, dflt_value: preset } of sqlite
    .prepare(`PRAGMA table_info(${table})`)
    .all())
    // prettier-ignore
    if (notnull === 1 && preset === null && !(String(name) in full))
      full[String(name)] = type === 'INTEGER' ? 0 : '[]'
  const names = Object.keys(full)
  sqlite
    .prepare(
      `INSERT INTO ${table} (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    )
    .run(...Object.values(full))
}
beforeEach(() => {
  const db = open()
  migrate(db, migrationDir)
  sqlite = db.sqlite
  sqlite.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON')
})

/** A chat with its room; the job is `job-<name>`. */
export function chat(name: string, room: Row = {}): string {
  put('rooms', { id: name, name, kind: 'room', archived: 0, ...room })
  sqlite.prepare('UPDATE jobs SET id = ? WHERE room_id = ? AND is_default = 1').run(`job-${name}`, name) // prettier-ignore
  return `job-${name}`
}
let clock = 0
export const tick = () => time(++clock)
export function turn(runId: string, jobId: string, more: Row = {}, status = 'running'): string {
  const { agent_id = 'coder', chain_id = `ask-${runId}`, ...rest } = more
  // As in the runtime: the row of the turn is there first, then its run is named.
  put('runs', { id: runId, status, profile: agent_id, started_at: time(++clock) })
  put('message_runs', {
    ...{ message_id: `m-${runId}`, turn_id: `t-${runId}`, job_id: jobId, room_id: jobId.slice(4) },
    ...{ agent_id, chain_id, state: 'active', created_at: time(clock), ...rest },
  })
  sqlite.prepare('UPDATE message_runs SET run_id = ? WHERE turn_id = ?').run(runId, `t-${runId}`)
  return runId
}
let seq = 0
/** A step of the turn, as the runtimes write it down. */
export const step = (runId: string, tool: string, preview: string, more: Row = {}) =>
  put('tool_calls', {
    run_id: runId,
    seq: ++seq,
    tool,
    preview,
    status: 'ok',
    started_at: time(++clock),
    ...more,
  })
export function over(runId: string, status: string): void {
  sqlite.prepare('UPDATE runs SET status = ?, ended_at = ? WHERE id = ?').run(status, time(++clock), runId) // prettier-ignore
  const state = status === 'completed' ? 'completed' : 'failed'
  sqlite.prepare('UPDATE message_runs SET state = ? WHERE run_id = ?').run(state, runId)
}
export const list = (runId: string, ...said: Said[]) => {
  const steps = new StepList(beforeOf(sqlite, runId))
  steps.whole(said, true, time(++clock))
  return saveList(sqlite, runId, steps.value(), time(clock))
}
export const s = (text: string, state: Said['state'] = 'to_do'): Said => ({ text, state })
export const NOTHING = { at: NOW, turns: [], items: [], itemsLeft: 0, over: [] }
export const read = (jobId: string, all = false): ChatWork =>
  ChatWorkSchema.parse(chatWork(sqlite, jobId, NOTHING, all))
export const home = () => HomeWorkSchema.parse(homeWork(sqlite, NOW))
export const seen = (work: ChatWork) =>
  work.agents.map((one) => [one.agentId, one.state, ...one.steps.map((step) => `${step.text}: ${step.state}`)]) // prettier-ignore

/** The chat has a goal at work in round 1. Answers how a turn of it is made, by its run. */
export function goal(jobId: string, id: string) {
  const roomId = jobId.slice(4)
  put('goals', {
    id,
    room_id: roomId,
    message_id: `card-${id}`,
    job_id: jobId,
    state: 'running',
    round: 1,
    updated_at: tick(),
  })
  const hidden = `goal-${id.padStart(24, '0')}`
  const work = chat(hidden)
  put('goal_rooms', { chat_job_id: jobId, room_id: hidden, job_id: work })
  return (runId: string, round: number | null, agent = 'coder') => {
    turn(runId, work, { agent_id: agent, chain_id: `the goal ${id}` })
    if (round !== null) {
      const first = sqlite.prepare('SELECT id FROM goal_parts WHERE goal_id = ? AND round = ? AND parent_id IS NULL').get(id, round) // prettier-ignore
      put('goal_parts', { id: `p-${runId}`, goal_id: id, round, parent_id: first ? String(first['id']) : null, agent_id: agent, state: 'done' }) // prettier-ignore
    }
    const part = round === null ? null : `p-${runId}`
    put('goal_steps', { goal_id: id, part_id: part, turn_id: `t-${runId}`, agent_id: agent, state: 'read' }) // prettier-ignore
  }
}
/** An exchange that paused, as the budget of a job holds one. */
export function pause(id: string, jobId: string, more: Row = {}): void {
  const held = {
    ...{ agentId: 'b', input: 'Go on', parentMessageId: 'x', chainId: 'x', fromAgentId: 'a' },
    ...{ roomId: jobId.slice(4), agents: ['a', 'b'], exchangeId: id, resume: 'live' },
  }
  put('exchanges', {
    ...{
      id,
      job_id: jobId,
      kind: 'ask',
      from_agent_id: 'a',
      to_agent_id: 'b',
      state: 'waiting_on_you',
    },
    ...{
      pause_reason: 'question_stopped',
      held: JSON.stringify(held),
      opened_by_turn_id: `o-${id}`,
    },
    ...{ round: 1, updated_at: tick(), ...more },
  })
}
