import type { JSONSchema7 } from 'json-schema'
import { z } from 'zod'
import type { Orchestrator } from '../../../domain/orchestration/executor.ts'
import type { ToolName } from '../../../domain/orchestration/commands.ts'
import { ORCHESTRATION_TOOLS } from '../../../mcp/handlers/orchestration.ts'
import { jsonWithoutKeys } from '../../../redact-keys.ts'
import { forgetKnownSecret, redact, registerKnownSecret } from '../../../redact.ts'
import type { OwnTool } from '../tool-specs.ts'
import type { Clock } from '../types.ts'
import { take } from './allowed.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// `orch.*` for the turn of a lead, inside the server. The capability of the turn is kept here, in memory, and joined to each
// call; no text, table or event has it, and the model has no field for it. domain/orchestration judges every call.

interface LeadTool {
  name: ToolName
  input: z.ZodObject
  spec: OwnTool
}
/** Where the words for an MCP client would be wrong here. */
const DESCRIPTIONS: Partial<Record<string, string>> = {
  'orch.plan': 'Record or replace the visible plan of the orchestration run. Executes nothing.',
}

/** Without `orch.receipt`: it is for an answer that got lost on its way, and none can here. */
const TOOLS: ReadonlyMap<string, LeadTool> = new Map(
  ORCHESTRATION_TOOLS.filter((tool) => tool.name !== 'orch.receipt').map((tool) => {
    const fields = Object.entries(tool.input).filter(
      ([field]) => field !== 'capability' && field !== 'commandId',
    )
    const input = z.strictObject(Object.fromEntries(fields))
    const name = tool.name as ToolName
    const parameters: JSONSchema7 = parametersOf(input)
    const description = DESCRIPTIONS[name] ?? tool.description
    return [name, { name, input, spec: { name, description, parameters } }]
  }),
)

/** How long a call waits for Score to write down that the turn began; the first one can be faster than that. */
const PENDING_WAIT_MS = 50
const PENDING_TRIES = 200

const NOT_LEADING = 'This turn doesn’t lead the job any more.'

export interface LeadTools {
  /** A lead's turn begins. */
  began(turn: { runId: string; agentId: string; capability: string }): void
  /** The turn is over: nothing of it is kept. */
  ended(runId: string): void
  right(agentId: string, name: string): GateFacts['own']
  /** Nothing for a turn that doesn't lead. */
  specs(runId: string): OwnTool[]
  runner: ToolRunner
}

export const LEAD_NAMES: readonly string[] = [...TOOLS.keys()]

export function createLeadTools(deps: {
  /** Asked at each call: the orchestrator is made after the engine. */
  orchestrator(this: void): Pick<Orchestrator, 'handleTool'>
  clock: Pick<Clock, 'sleep'>
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
  onError(this: void, error: unknown): void
}): LeadTools {
  const turns = new Map<string, { agentId: string; capability: string }>()
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: deps.toolText(Buffer.from(text)),
  })
  return {
    began({ runId, agentId, capability }) {
      registerKnownSecret(capability)
      turns.set(runId, { agentId, capability })
    },
    ended(runId) {
      const turn = turns.get(runId)
      if (!turn) return
      turns.delete(runId)
      forgetKnownSecret(turn.capability)
    },
    right(agentId, name) {
      if (!TOOLS.has(name)) return null
      const leads = [...turns.values()].some((turn) => turn.agentId === agentId)
      return leads ? 'allowed' : 'not_allowed'
    },
    specs: (runId) => (turns.has(runId) ? [...TOOLS.values()].map(({ spec }) => spec) : []),
    runner: {
      async run(allowed, signal) {
        const call = take(allowed)
        const tool = call.tool === 'own' ? TOOLS.get(call.name) : undefined
        if (call.tool !== 'own' || !tool) throw new Error('This runner is for leading only')
        const { agentId, runId, requestId } = allowed
        const checked = checkedArguments(tool.input, call.args)
        if (!checked.ok) return answer('error', checked.text)
        try {
          for (let tries = 1; ; tries += 1) {
            const turn = turns.get(runId)
            if (signal.aborted) return answer('error', TURN_STOPPED)
            if (turn?.agentId !== agentId) return answer('error', NOT_LEADING)
            const { capability } = turn
            const result = await deps
              .orchestrator()
              .handleTool(agentId, tool.name, { ...checked.args, capability, commandId: requestId })
            if (result.kind === 'unauthorized') return answer('error', NOT_LEADING)
            const { receipt } = result
            if (receipt.status === 'retry' && tries < PENDING_TRIES) {
              // Rejects at a stop, which the next round sees.
              await deps.clock.sleep(PENDING_WAIT_MS, signal).catch(() => undefined)
              continue
            }
            return answer(receipt.status === 'ok' ? 'ok' : 'error', jsonWithoutKeys(receipt))
          }
        } catch (error) {
          // For the log, which must not have the capability either: it is still known here.
          deps.onError(new Error(redact(error instanceof Error ? error.message : String(error))))
          // It may have been written before what went wrong after it.
          return answer('unknown', 'The tool failed.')
        }
      },
    },
  }
}
