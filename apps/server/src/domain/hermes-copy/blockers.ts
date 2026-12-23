import type { CopyBlocker, HermesCommand, HermesCopyTarget } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isHermesRuntime, isLeftInHermes, runtimeOfAgent } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { readAgentNames } from '../agents.ts'
import { blockersOf, shownBlockers } from '../engine-change/blockers.ts'
import { noSuchAgent } from '../score-agents/lifecycle.ts'
import type { HermesJob, HermesSource, HermesTask } from './types.ts'

// What Score's own database says about a move from Hermes, and what the person does in Hermes (RT.R7-3). Nothing here writes.

/** The agent is one of the team and runs on Hermes, or why it can't be moved. */
export function assertOnHermes(sqlite: DatabaseSync, agentId: string): void {
  // Asked first: the list of the team has no such agent.
  if (isLeftInHermes(sqlite, agentId))
    throw new HttpError(
      422,
      'unsupported_agent',
      'This agent was left in Hermes. Take it back first.',
    )
  if (!readAgentNames(sqlite).some(({ id }) => id === agentId)) throw noSuchAgent()
  if (!isHermesRuntime(runtimeOfAgent(sqlite, agentId)))
    throw new HttpError(422, 'unsupported_agent', 'This agent doesn’t run on Hermes.')
}

/** The other agents of the team that are still on Hermes and weren't left there. */
export const othersOnHermes = (sqlite: DatabaseSync, agentId: string): string[] =>
  readAgentNames(sqlite)
    .map(({ id }) => id)
    .filter(
      (id) =>
        id !== agentId &&
        isHermesRuntime(runtimeOfAgent(sqlite, id)) &&
        !isLeftInHermes(sqlite, id),
    )

/**
 * Everything of Score's own that stands in the way: that of every change of engine, and what only an agent on Hermes has. The
 * move asks again in its transaction. `none`: the agent is to be left in Hermes.
 */
export function ownBlockers(
  sqlite: DatabaseSync,
  agentId: string,
  to: HermesCopyTarget | 'none',
): CopyBlocker[] {
  const has = (sql: string) => sqlite.prepare(sql).get(agentId) !== undefined
  const only: CopyBlocker[] = []
  const add = (id: string, label: string) => only.push({ kind: 'run', id, label })
  if (has("SELECT 1 FROM bot_takeovers WHERE agent_id = ? AND state != 'ended' LIMIT 1"))
    add('takeover', 'Somebody has taken over its desktop')
  if (
    has("SELECT 1 FROM profile_operations WHERE target_name = ? AND state != 'completed' LIMIT 1")
  )
    add('profile', 'A change of its Hermes profile isn’t finished')
  // Resume would let them go on in Hermes, for an agent that works in Score by then.
  if (has('SELECT 1 FROM agent_paused_tasks WHERE agent_id = ? LIMIT 1'))
    add('paused', 'Its pause holds tasks in Hermes. Resume the agent first')
  return [
    ...shownBlockers(blockersOf(sqlite, agentId, to)).map(({ kind, id, label }) => ({
      ...{ kind, id, label },
    })),
    ...only,
  ]
}

/** What Hermes itself takes as the name of a profile or a board, and of a job or a task. Neither can be read as an option or by a shell. */
const PROFILE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const JOB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** The command, or null when a word of it isn't one that is known to be harmless. */
export const pauseCommand = (agentId: string, jobId: string): string | null =>
  PROFILE.test(agentId) && JOB.test(jobId) ? `hermes -p ${agentId} cron pause ${jobId}` : null
/** On hold a task is `scheduled`: it doesn't start by itself, and it comes along as one that waits for a person. */
const boardCommand = ({ board, id }: Pick<HermesTask, 'board' | 'id'>, verb: string) =>
  PROFILE.test(board) && JOB.test(id)
    ? `hermes -p default kanban --board ${board} ${verb} ${id}`
    : null
export const holdCommand = (task: Pick<HermesTask, 'board' | 'id'>): string | null =>
  boardCommand(task, 'schedule')
const stopCommand = (agentId: string): string | null =>
  PROFILE.test(agentId) ? `hermes -p ${agentId} gateway stop` : null

/** After the way back: the opposite of each command above. `jobs`: the ones that were copied, by their ids there. */
export function commandsBack(
  agentId: string,
  jobs: readonly { id: string; title: string }[],
): HermesCommand[] {
  if (!PROFILE.test(agentId)) return []
  return [
    ...jobs
      .filter(({ id }) => JOB.test(id))
      .map(({ id, title }) => ({
        why: `Turn “${title}” on again in Hermes, if you paused it for the move.`,
        command: `hermes -p ${agentId} cron resume ${id}`,
      })),
    {
      why: 'Start its gateway in Hermes again, if you stopped it.',
      command: `hermes -p ${agentId} gateway start`,
    },
  ]
}

type Gateway = Awaited<ReturnType<HermesSource['extras']>>['gateway']
const SHARED = 'default'

/**
 * Whose gateway may be stopped after this move. That of `default` can be the one of the whole computer, so it comes with the
 * last agent, whenever `default` itself moved; never when it was left in Hermes.
 */
export function gatewaysToStop(sqlite: DatabaseSync, agentId: string): string[] {
  const last = othersOnHermes(sqlite, agentId).length === 0
  if (agentId === SHARED) return last ? [SHARED] : []
  const moved =
    sqlite
      .prepare('SELECT 1 FROM hermes_copies WHERE agent_id = ? AND returned_at IS NULL')
      .get(SHARED) !== undefined
  return last && moved ? [agentId, SHARED] : [agentId]
}

/** What the person does in Hermes. A job without a command is named among the blockers, with the word to do it by hand. */
export function commandsFor(
  agentId: string,
  { jobs, tasks }: { jobs: readonly HermesJob[]; tasks: readonly HermesTask[] },
  gateways: readonly { id: string; state: Gateway }[],
): HermesCommand[] {
  const commands: HermesCommand[] = []
  for (const job of jobs) {
    const command = job.enabled ? pauseCommand(agentId, job.id) : null
    if (command !== null)
      commands.push({
        why: `Pause “${job.name || job.id}”, or it would go on in Hermes too.`,
        command,
      })
  }
  for (const task of tasks) {
    if (task.status !== 'ready' || task.assignee !== agentId) continue
    const command = holdCommand(task)
    if (command !== null)
      commands.push({
        why: `Hold “${task.title}”, or Hermes can start it too. If the agent goes back: ${boardCommand(task, 'unblock')}`,
        command,
      })
  }
  for (const { id, state } of gateways) {
    const command = state === 'off' ? null : stopCommand(id)
    if (command === null) continue
    const why = [
      state === 'on'
        ? 'After the move: stop its gateway in Hermes.'
        : 'After the move: stop its gateway in Hermes, if it is on. Score couldn’t see that.',
      id === SHARED ? 'This can stop the gateway of all your Hermes agents.' : null,
    ]
    commands.push({ why: why.filter((one) => one !== null).join(' '), command })
  }
  return commands
}
