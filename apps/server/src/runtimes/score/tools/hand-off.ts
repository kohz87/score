import { ExchangeActionSchema, type ExchangeAction } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import {
  answersQuestion,
  routesWork,
  stageAction,
  turnById,
} from '../../../domain/exchanges/actions.ts'
import { joinsRooms } from '../../../domain/room-agents.ts'
import { jsonWithoutKeys } from '../../../redact-keys.ts'
import type { OwnTool } from '../tool-specs.ts'
import { take } from './allowed.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// Handing work on, inside the server. Names, fields and words follow hermes-plugin/score_bridge/exchanges.py, without its two
// fields that only a bridge needs: the turn and the id of the action are the engine's. domain/exchanges judges every action.

type Kind = ExchangeAction['action']

const COMMON =
  'Use this for your current turn in a Score exchange. The action takes effect when the turn ends, and only if the turn ' +
  'completes. Use at most one routing action per turn (handoff, ask, review, approve or send_back), except that score_ask ' +
  'may be called once for each of several agents: they work at the same time and all answers come back together. To replace a second ' +
  "one, pass replaces with the first action's command id. score_approve and score_send_back are only for the reviewer of " +
  'an open review.'
const REPLY =
  ' score_reply marks the answer to a question you were asked; otherwise the whole final reply is the answer.'
const DECIDE =
  'Only when Score asked you, as the lead, to decide on a paused exchange; once per exchange.'
const WORDS: Record<Kind, string> = {
  handoff: 'Hand work on to another agent.',
  ask: 'Ask another agent a question or for a piece of work. To ask several at once, call it for each of them.',
  review: 'Ask another agent to review the work.',
  approve: 'Approve the work you are reviewing.',
  send_back: 'Send reviewed work back for changes.',
  reply: 'Mark your answer to a question Score asked you.',
  extend: `${DECIDE} Give the paused exchange more turns.`,
  stop_exchange: `${DECIDE} Stop the paused exchange.`,
}
const FIELDS: Record<string, string> = {
  to: 'Agent id to send to.',
  note: 'Note for the recipient (at most 4000 UTF-8 bytes).',
  question: 'Question for the recipient (at most 4000 UTF-8 bytes).',
  text: 'The answer text (at most 8000 UTF-8 bytes).',
  turns: 'How many more turns.',
  replaces: 'The command id of the routing action this one replaces.',
  comments:
    'Optional notes pinned to lines of files you or others changed in this job (at most 1000 UTF-8 bytes each).',
}

interface HandOff {
  action: Kind
  input: z.ZodObject
  spec: Omit<OwnTool, 'description'>
}
/** The contract's own schema of each action, without the field that names it. */
const TOOLS: ReadonlyMap<string, HandOff> = new Map(
  ExchangeActionSchema.options.map(({ shape }) => {
    const { action: kind, ...fields } = shape
    const [action] = [...kind.values]
    const input = z.strictObject(
      Object.fromEntries(
        Object.entries(fields as z.ZodRawShape).map(([name, schema]) => [
          name,
          (schema as z.ZodType).describe(FIELDS[name]!),
        ]),
      ),
    )
    const name = `score_${action!}`
    return [name, { action: action!, input, spec: { name, parameters: parametersOf(input) } }]
  }),
)

/** The open turn of the agent that may hand work on: in a room that routes with exchanges, and not one that only plans. */
function actingTurn(sqlite: DatabaseSync, agentId: string, runId: string | null): string | null {
  if (!joinsRooms(sqlite, agentId)) return null
  const row = sqlite
    .prepare(
      `SELECT m.turn_id AS id FROM runs r JOIN message_runs m ON m.turn_id = r.score_turn_id JOIN rooms o ON o.id = m.room_id
       WHERE r.profile = ?1 AND (?2 IS NULL OR r.id = ?2) AND r.runtime = 'score'
         AND r.status IN ('queued', 'running', 'waiting_for_approval') AND m.agent_id = r.profile AND m.state = 'active'
         AND m.job_id IS NOT NULL AND m.plan_first = 0 AND m.purpose IS NULL AND m.orchestration_attempt_id IS NULL
         AND o.routing = 'exchanges' AND o.kind != 'direct' LIMIT 1`,
    )
    .get(agentId, runId) as { id: string } | undefined
  return row?.id ?? null
}

/** For the gate, which knows the agent only; the runner looks at the turn itself. Null: not one of these tools. */
export const handOffRight = (
  sqlite: DatabaseSync,
  agentId: string,
  name: string,
): GateFacts['own'] =>
  TOOLS.has(name) ? (actingTurn(sqlite, agentId, null) ? 'allowed' : 'not_allowed') : null

/** The tools of this turn; none when there is nobody to hand work to. `score_reply` and the words about it are there only when the turn has a question to answer. */
export function handOffSpecs(
  sqlite: DatabaseSync,
  { agentId, runId }: { agentId: string; runId: string },
): OwnTool[] {
  const turnId = actingTurn(sqlite, agentId, runId)
  const turn = turnId === null ? null : turnById(sqlite, turnId)
  if (!turn || !routesWork(sqlite, turn)) return []
  const reply = answersQuestion(sqlite, turn)
  return [...TOOLS.values()]
    .filter(({ action }) => reply || action !== 'reply')
    .map(({ action, spec }) => ({
      ...spec,
      description: `${COMMON}${reply ? REPLY : ''} ${WORDS[action]}`,
    }))
}

export const HAND_OFF_NAMES: readonly string[] = [...TOOLS.keys()]

export function createHandOffTools(deps: {
  db: ScoreDb
  now(this: void): number
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
}): ToolRunner {
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: deps.toolText(Buffer.from(text)),
  })
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      const tool = call.tool === 'own' ? TOOLS.get(call.name) : undefined
      if (call.tool !== 'own' || !tool) throw new Error('This runner is for hand-offs only')
      const { agentId, runId, requestId } = allowed
      const checked = checkedArguments(tool.input, call.args)
      if (!checked.ok) return answer('error', checked.text)
      const action = ExchangeActionSchema.parse({ ...checked.args, action: tool.action })
      const receipt = deps.db.tx((sqlite) => {
        const turnId = signal.aborted ? null : actingTurn(sqlite, agentId, runId)
        const turn = turnId === null ? null : turnById(sqlite, turnId)
        // `bridge` means "given by a tool, not by a block in the text": the column's CHECK knows only these two words, and a
        // table isn't rebuilt for a name. The request's id makes the same call one action, however often it is staged.
        return (
          turn &&
          stageAction(
            sqlite,
            { turn, commandId: requestId, action, channel: 'bridge' },
            new Date(deps.now()).toISOString(),
          )
        )
      })
      if (!receipt) return answer('error', TURN_STOPPED)
      return receipt.status === 'staged'
        ? answer('ok', jsonWithoutKeys(receipt))
        : answer('error', receipt.message)
    },
  }
}
