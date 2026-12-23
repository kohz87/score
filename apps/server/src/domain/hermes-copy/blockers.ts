import type { CopyBlocker, HermesCommand, HermesCopyTarget } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import {
  isHermesRuntime,
  isLeftInHermes,
  isReservedId,
  runtimeOfAgent,
} from '../../engines/engine-of.ts'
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

/** The same for a move. A Hermes profile can have a name that Score keeps for itself, and stays in Hermes then. */
export function assertMovable(sqlite: DatabaseSync, agentId: string): void {
  assertOnHermes(sqlite, agentId)
  if (isReservedId(agentId))
    throw new HttpError(
      422,
      'unsupported_agent',
      `Score uses the name “${agentId}” for the shared browser, so an agent of Score can’t have it. Rename the profile in Hermes first.`,
    )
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
  const add = (id: string, label: string) => only.push({ kind: 'run', id, label, target: null })
  if (has("SELECT 1 FROM bot_takeovers WHERE agent_id = ? AND state != 'ended' LIMIT 1"))
    add('takeover', 'Somebody has taken over its desktop')
  if (
    has("SELECT 1 FROM profile_operations WHERE target_name = ? AND state != 'completed' LIMIT 1")
  )
    add('profile', 'A change of its Hermes profile isn’t finished')
  // Resume would let them go on in Hermes, for an agent that works in Score by then.
  if (has('SELECT 1 FROM agent_paused_tasks WHERE agent_id = ? LIMIT 1'))
    add('paused', 'Its pause holds tasks in Hermes. Resume the agent first')
  return [...shownBlockers(blockersOf(sqlite, agentId, to)), ...only]
}

/** What Hermes itself takes as the name of a profile or a board, and of a job or a task. Neither can be read as an option or by a shell. */
const PROFILE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const JOB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** What the person does in Hermes for a move, each with what undoes it. Every command that Score shows is made from this. */
const PAIRS = {
  job: { first: 'cron pause', back: 'cron resume' },
  // On hold a task is `scheduled`: it doesn't start by itself, and it comes along as one that waits for a person.
  task: { first: 'schedule', back: 'unblock' },
  gateway: { first: 'gateway stop', back: 'gateway start' },
} as const
type Pair = Record<'first' | 'back', string>
type TaskRef = Pick<HermesTask, 'board' | 'id'>

/** Both commands, or null when a word of them isn't one that is known to be harmless. */
const pairOf = (known: boolean, { first, back }: Pair, line: (verb: string) => string) =>
  known ? { first: line(first), back: line(back) } : null
const jobPair = (agentId: string, id: string): Pair | null =>
  pairOf(
    PROFILE.test(agentId) && JOB.test(id),
    PAIRS.job,
    (verb) => `hermes -p ${agentId} ${verb} ${id}`,
  )
const taskPair = ({ board, id }: TaskRef): Pair | null =>
  pairOf(
    PROFILE.test(board) && JOB.test(id),
    PAIRS.task,
    (verb) => `hermes -p default kanban --board ${board} ${verb} ${id}`,
  )
const gatewayPair = (agentId: string): Pair | null =>
  pairOf(PROFILE.test(agentId), PAIRS.gateway, (verb) => `hermes -p ${agentId} ${verb}`)

export const pauseCommand = (agentId: string, jobId: string): string | null =>
  jobPair(agentId, jobId)?.first ?? null
export const holdCommand = (task: TaskRef): string | null => taskPair(task)?.first ?? null

/** After the way back: the opposite of what `commandsFor` said, for what was copied, by its ids there. */
export function commandsBack(
  agentId: string,
  jobs: readonly { id: string; title: string }[],
  tasks: readonly (TaskRef & { title: string })[],
): HermesCommand[] {
  const say = (why: string, pair: Pair | null) => (pair ? [{ why, command: pair.back }] : [])
  return [
    ...jobs.flatMap(({ id, title }) =>
      say(
        `Turn “${title}” on again in Hermes, if you paused it for the move.`,
        jobPair(agentId, id),
      ),
    ),
    ...tasks.flatMap((task) =>
      say(
        `Let go of “${task.title}” in Hermes, if you held it for the move and it is to be done there. Archive its copy in Score then, or it can be done twice.`,
        taskPair(task),
      ),
    ),
    ...say('Start its gateway in Hermes again, if you stopped it.', gatewayPair(agentId)),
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
    if (!['ready', 'todo'].includes(task.status) || task.assignee !== agentId) continue
    const pair = taskPair(task)
    if (pair !== null && task.status === 'todo') {
      // R7-5g: nothing is in the way now, but Hermes makes it ready when what it waits for is done.
      const when =
        task.waitsFor.length > 0 ? 'once what it waits for is done' : 'when it is let go of there'
      commands.push({
        why: `Hold “${task.title}”. It waits now, but Hermes can still start it after the move, ${when}, and then it is done twice. If the agent goes back: ${pair.back}`,
        command: pair.first,
      })
      continue
    }
    if (pair !== null)
      commands.push({
        why: `Hold “${task.title}”, or Hermes can start it too. If the agent goes back: ${pair.back}`,
        command: pair.first,
      })
  }
  for (const { id, state } of gateways) {
    const pair = state === 'off' ? null : gatewayPair(id)
    if (pair === null) continue
    const why = [
      state === 'on'
        ? 'After the move: stop its gateway in Hermes.'
        : 'After the move: stop its gateway in Hermes, if it is on. Score couldn’t see that.',
      id === SHARED ? 'This can stop the gateway of all your Hermes agents.' : null,
    ]
    commands.push({ why: why.filter((one) => one !== null).join(' '), command: pair.first })
  }
  return commands
}
