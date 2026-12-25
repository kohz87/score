import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { GIVE_TOOLS } from '../../../domain/main-agent/give.ts'
import { mainAgent } from '../../../domain/main-agent/main.ts'
import { homeTurn } from '../../../domain/main-agent/passed.ts'
import { GIVEN_TOOLS, isAsked } from '../../../domain/main-agent/given-tools.ts'
import { ANSWER, ASK_START, GIVE } from '../../../domain/main-agent/team-text.ts'
import { FINISH } from '../../../domain/score-tasks/opening.ts'
import { taskOfRun } from '../../../domain/score-tasks/belongs.ts'
import { readTaskRow } from '../../../domain/score-tasks/rows.ts'
import { TASK_END_TOOLS } from '../../../domain/score-tasks/tools.ts'
import { mayTell } from '../../../domain/telling/turn.ts'
import { actsInProcess } from '../../../engines/engine-of.ts'
import { HttpError } from '../../../errors.ts'
import { mcpAccessState } from '../../../mcp/access.ts'
import { APP_TOOLS } from '../../../mcp/handlers/apps.ts'
import { BOARD_TOOLS } from '../../../mcp/handlers/boards.ts'
import { ownTools } from '../../../mcp/handlers/index.ts'
import { KNOWLEDGE_TOOLS } from '../../../mcp/handlers/knowledge.ts'
import { assertSwitches, refusalText } from '../../../mcp/handlers/rights.ts'
import { ROOM_TOOLS } from '../../../mcp/handlers/rooms.ts'
import { TELL, TELL_TOOLS } from '../../../mcp/handlers/tell.ts'
import { TASK_MAKE_TOOLS, TASK_TOOLS } from '../../../mcp/handlers/tasks.ts'
import type { Caller, HandlerDeps, OwnTool } from '../../../mcp/handlers/types.ts'
import { jsonWithoutKeys } from '../../../redact-keys.ts'
import type { OwnTool as OwnToolSpec } from '../tool-specs.ts'
import { take, type Allowed } from './allowed.ts'
import { ASK_PERSON, TURN_STOPPED, type AskPerson } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// Score's own tools for Score's own agents (RT-runtime.md 7.5): the handlers of the MCP server, called inside the server. Who
// calls, and for which chat and job, is read from the run's row, so no argument can name another agent.

/** The turn a call belongs to. All of it is the engine's. */
export interface OwnCaller {
  agentId: string
  runId: string
  jobId: string
  roomId: string
  turnId: string
}

/** `orch.*` is for a lead's turn (RT.R3-11). */
const OFFERED: ReadonlyMap<string, OwnTool> = new Map(
  [
    ...[...ROOM_TOOLS, ...TASK_TOOLS, ...TASK_MAKE_TOOLS, ...TASK_END_TOOLS],
    ...[...KNOWLEDGE_TOOLS, ...BOARD_TOOLS, ...APP_TOOLS, ...GIVE_TOOLS, ...GIVEN_TOOLS],
    ...TELL_TOOLS,
  ].map((tool) => [tool.name, tool]),
)
const CREATE = TASK_MAKE_TOOLS[0]!.name
/** They come with being the main agent, with having given work out, or with the person's list for Telegram, and need no switch. */
const NO_SWITCH: ReadonlySet<string> = new Set([GIVE, ANSWER, ASK_START, TELL])
/** What these parts can serve to Score's own agents: those three are in no list of the MCP server. */
export const servedTools = (handlers: HandlerDeps): readonly OwnTool[] => [
  ...ownTools(handlers),
  ...GIVE_TOOLS,
  ...GIVEN_TOOLS,
]
/** Only for a turn that works on a task of its agent. */
const ENDS_A_TASK: ReadonlySet<string> = new Set(TASK_END_TOOLS.map(({ name }) => name))

function worksOnTask(sqlite: DatabaseSync, agentId: string, runId: string): boolean {
  const id = taskOfRun(sqlite, runId)
  const task = id === null ? undefined : readTaskRow(sqlite, id)
  return task?.status === 'running' && task.assignee === agentId
}

/** Where the words for an MCP client would be wrong here. */
const DESCRIPTIONS: Partial<Record<string, string>> = {
  'rooms.post':
    'Post a message into another Score room you are in. It appears as written by you. It does not wake other agents, and @mentions in it are not routed. Your reply already goes to the chat you are answering in, so don’t post there.',
  'tasks.comment': 'Add a comment to a Score task assigned to you or waiting for your review.',
}

type Note = Awaited<ReturnType<NonNullable<HandlerDeps['knowledge']>['read']>>

/** Whose words an answer holds. The model gets them under `content`, apart from this. */
const AUTHORS: Partial<Record<string, string>> = {
  'rooms.list': 'The people and agents of these rooms; `from` names who wrote a message.',
  'tasks.list': 'Whoever made these tasks, and the agents that worked on them.',
  'knowledge.search': 'Whoever wrote these notes and documents.',
  'knowledge.read': 'Whoever wrote this note or document.',
  'knowledge.tag': 'Whoever tagged this note.',
  'boards.list': 'Whoever named these boards.',
  'boards.read': 'The people and agents that drew on this board; `by` names who added a card.',
  'apps.list': 'Whoever named these apps.',
  'apps.read': 'The agents and people that made this app and its data. The guide is Score’s.',
  // The text that somebody else set meanwhile is in it.
  'boards.change': 'Score, and whoever wrote the texts that it repeats.',
}

const NOT_AVAILABLE = "This tool isn't available to you."
const FAILED = 'The tool failed.'
const NOT_WHOLE =
  'You can’t see all of this note: it is too long, or a key was taken out of it. So you can’t replace it. Write a new note instead.'
const SAME_CHAT = 'Your reply already goes to this chat.'

/** The agent ends a task with Score's own tools. One of Hermes' may have them over MCP, under a name only its client knows. */
export const hasTaskTools = (sqlite: DatabaseSync, agentId: string): boolean =>
  actsInProcess(sqlite, agentId) && ownRight(sqlite, agentId, FINISH) === 'allowed'

/**
 * The agent's right to one of Score's own tools, for the gate's facts; null when a Score agent has no such tool. Asking the
 * person needs no switch: it changes nothing.
 */
export function ownRight(sqlite: DatabaseSync, agentId: string, name: string): GateFacts['own'] {
  if (name === ASK_PERSON.name) return 'allowed'
  // The person's list in Settings is its switch, and the tool says why not.
  if (name === TELL) return 'allowed'
  // It comes with being the main agent, and with nothing else. In which turn, `tasks.give` looks at itself.
  if (name === ANSWER) return isAsked(sqlite, agentId) ? 'allowed' : 'not_allowed'
  if (name === GIVE || name === ASK_START)
    return mainAgent(sqlite)?.agentId === agentId ? 'allowed' : 'not_allowed'
  const tool = OFFERED.get(name)
  if (!tool) return null
  const { enabled, writesEnabled } = mcpAccessState(sqlite, agentId)
  return enabled && (writesEnabled || !tool.writes) ? 'allowed' : 'not_allowed'
}

/** The tools this agent has a right to now, for `ToolFacts.own`. */
export function ownToolSpecs(
  sqlite: DatabaseSync,
  { agentId, runId }: Pick<OwnCaller, 'agentId' | 'runId'>,
): OwnToolSpec[] {
  const onTask = worksOnTask(sqlite, agentId, runId)
  const gives = homeTurn(sqlite, { agentId, runId }) !== null
  return (
    [...OFFERED.values(), ASK_PERSON]
      .filter(({ name }) => onTask || !ENDS_A_TASK.has(name))
      // One way to make a task: `tasks.create` waits for the person, who has just asked for it here.
      .filter(({ name }) => name !== (gives ? CREATE : GIVE) && (gives || name !== ASK_START))
      .filter(({ name }) => name !== TELL || mayTell(sqlite, { agentId, runId }))
      .filter(({ name }) => ownRight(sqlite, agentId, name) === 'allowed')
      .map(({ name, description, input }) => ({
        name,
        description: DESCRIPTIONS[name] ?? description,
        parameters: parametersOf(z.strictObject(input)),
      }))
  )
}

const CallerRow = z.object({ jobId: z.string(), roomId: z.string(), turnId: z.string() })

/** Null: the run is over, or isn't a turn of this agent. */
export function ownCaller(
  sqlite: DatabaseSync,
  { runId, agentId }: Pick<Allowed, 'runId' | 'agentId'>,
): OwnCaller | null {
  const row = sqlite
    .prepare(
      `SELECT s.job_id AS jobId, s.room_id AS roomId, r.score_turn_id AS turnId
       FROM runs r JOIN score_sessions s ON s.agent_id = r.profile AND s.session_id = r.session_id
       WHERE r.id = ? AND r.profile = ? AND r.runtime = 'score' AND r.score_turn_id IS NOT NULL
         AND r.status IN ('queued', 'running', 'waiting_for_approval')`,
    )
    .get(runId, agentId)
  return row === undefined ? null : { agentId, runId, ...CallerRow.parse(row) }
}

export interface OwnToolParts {
  handlers: HandlerDeps
  askPerson: Pick<AskPerson, 'ask'>
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
  onError(this: void, error: unknown): void
}

export function createOwnTools({
  handlers,
  askPerson,
  toolText,
  onError,
}: OwnToolParts): ToolRunner {
  const { db } = handlers
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: toolText(Buffer.from(text)),
  })
  /** Whether the agent gets every character of the note: none cut off, and no key taken out. */
  const isWhole = (note: Note): boolean => {
    const text = JSON.stringify({ author: AUTHORS['knowledge.read'], content: note })
    return !note.truncated && toolText(Buffer.from(jsonWithoutKeys(JSON.parse(text)))) === text
  }
  const seesWhole = async (agentId: string, path: string): Promise<boolean> => {
    const note = await handlers.knowledge!.read(agentId, path).catch((error: unknown) => {
      // The write itself says what is wrong with the path.
      if (error instanceof HttpError) return null
      throw error
    })
    return note === null || isWhole(note)
  }
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'own') throw new Error("This runner is for Score's own tools only")
      const { agentId, runId, requestId } = allowed
      const assertOpen = (sqlite: DatabaseSync) => {
        if (signal.aborted || !ownCaller(sqlite, allowed))
          throw new HttpError(409, 'stopped', TURN_STOPPED)
      }
      const from = db.read((sqlite) => ownCaller(sqlite, allowed))
      if (signal.aborted || !from) return answer('error', TURN_STOPPED)

      if (call.name === ASK_PERSON.name) {
        const checked = checkedArguments(z.strictObject(ASK_PERSON.input), call.args)
        if (!checked.ok) return answer('error', checked.text)
        try {
          const said = await askPerson.ask(
            { agentId, runId, requestId, assertOpen },
            checked.args,
            signal,
          )
          return answer(said.state, said.text)
        } catch (error) {
          if (error instanceof HttpError) return answer('error', refusalText(error))
          throw error
        }
      }

      // Also only what these parts can serve: without a knowledge base there are no knowledge tools.
      const tool = servedTools(handlers).find(({ name }) => name === call.name && OFFERED.has(name))
      // A helper speaks to its agent, never to the person.
      if (!tool || (tool.name === TELL && allowed.helperId !== undefined))
        return answer('error', NOT_AVAILABLE)
      const checked = checkedArguments(z.strictObject(tool.input), call.args)
      if (!checked.ok) return answer('error', checked.text)
      if (tool.name === 'rooms.post' && checked.args['roomId'] === from.roomId)
        return answer('error', SAME_CHAT)
      // `<run>:<reply>:<call>`, as `turn-tools.ts` makes it.
      const reply = requestId.slice(0, requestId.lastIndexOf(':'))
      const caller: Caller = { agentId, via: 'engine', runId, reply, assertOpen }
      try {
        // The person may have turned a switch since the gate looked; a write looks once more in its own transaction.
        if (!NO_SWITCH.has(tool.name)) assertSwitches(handlers.access.get(agentId), tool.writes)
        if (tool.name === 'knowledge.write' && typeof checked.args['expectedEtag'] === 'string') {
          const { path } = checked.args as { path: string }
          // Asked for the note as it is now; when it changed since the agent read it, the etag says so.
          if (!(await seesWhole(agentId, path))) return answer('error', NOT_WHOLE)
        }
        const result = await tool.run(caller, checked.args, handlers)
        const author = AUTHORS[tool.name]
        const given = (content: unknown) =>
          answer('ok', jsonWithoutKeys(author ? { author, content } : content))
        if (tool.name !== 'knowledge.read') return given(result)
        const note = result as Note
        if (isWhole(note)) return given(note)
        const notice = [note.notice, NOT_WHOLE].filter(Boolean).join(' ')
        return given({ ...note, etag: null, truncated: true, notice })
      } catch (error) {
        if (error instanceof HttpError) return answer('error', refusalText(error))
        onError(error)
        // A write may have happened before what went wrong after it.
        return answer(tool.writes ? 'unknown' : 'error', FAILED)
      }
    },
  }
}
