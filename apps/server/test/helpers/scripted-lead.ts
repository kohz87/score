import type { OrchReceipt } from '@score/contract'
import type { ToolName } from '../../src/domain/orchestration/commands.ts'
import type { Orchestrator } from '../../src/domain/orchestration/executor.ts'

// What the made-up models of a job do, without a model: a turn that leads runs a script, which calls the `orch.*` tools in
// this process with the capability of its turn; a step says one text. `score-team.ts` plays both on Score's own engine.

export interface LeadStep {
  id: string
  status: string
  agent: string
  after: string[]
  instruction: string
}
export interface LeadTurn {
  /** The input as the model gets it. The capability is not in it. */
  input: string
  capability: string
  goal: string
  allowedAgents: string[]
  steps: LeadStep[]
  /** Calls a tool as this lead; `commandId` defaults to a fresh one. */
  call(tool: ToolName, args?: Record<string, unknown>, commandId?: string): Promise<LeadCallResult>
}
export type LeadCallResult = OrchReceipt | { status: 'unauthorized'; message: string }
export type LeadScript = (turn: LeadTurn) => Promise<string | void>

/** A turn that the engine has begun. `capability` is only there when it leads. */
export interface Begun {
  runId: string
  turnId: string
  agentId: string
  input: string
  capability: string | undefined
}
/** How the turn goes: `fail` ends in an error, `hold` works in silence until it is stopped, `lose` ends without proof that its work has ended. */
export type Played =
  | { text: string }
  | { hold: true }
  | { fail: true; text?: string }
  | { lose: true }
  /** It calls tools by the names a model sees, and then says `say`, once it has their answers. */
  | { calls: [name: string, args: object][]; thinking?: string; say(answers: string[]): string }

export interface LeadOptions {
  script?: LeadScript | undefined
  /** What a step says (default: what the team says). */
  stepReply?: (run: { agentId: string; input: string }) => string | undefined
  /** Steps that stay at work until they are stopped (default: the input has `[fake:hold]`). */
  holdStep?: (run: { agentId: string; input: string }) => boolean
}

const STEP =
  /^- (s\d+) \[([a-z_]+)(?:: [^\]]*)?\] agent=(\S+)(?: after=(\S+))?(?: replaces=\S+)? result_revision=\d+: (.*)$/

function readInput(input: string): Pick<LeadTurn, 'goal' | 'allowedAgents' | 'steps'> {
  return {
    goal: /<<<GOAL\n([\s\S]*?)\nGOAL>>>/.exec(input)?.[1] ?? '',
    allowedAgents: /^Allowed agents: (.*)\.$/m.exec(input)?.[1]?.split(', ') ?? [],
    steps: input.split('\n').flatMap((line) => {
      const [, id, status, agent, after, instruction] = STEP.exec(line) ?? []
      return id === undefined
        ? []
        : [
            {
              ...{ id, status: status!, agent: agent!, instruction: instruction! },
              after: after?.split(',') ?? [],
            },
          ]
    }),
  }
}

const OPEN = ['pending_gate', 'queued', 'admitted', 'unknown']
const BAD = ['failed', 'blocked', 'rejected', 'cancelled', 'not_started']

/** Plans two steps, waits for them, finishes. `[fake:ask]` in the goal makes it ask a question first. */
const planTwoSteps: LeadScript = async ({ steps, goal, input, allowedAgents, call }) => {
  if (steps.length === 0) {
    if (goal.includes('[fake:ask]') && !input.includes('ANSWER q1')) {
      await call('orch.ask', { question: 'Which audience is this for?' })
      return 'I asked a question and will continue when it is answered.'
    }
    const [first, second = first] = allowedAgents
    if (!first) return 'No agent to hand work to.'
    await call('orch.plan', { entries: ['Draft the work', 'Review it'] })
    const instruction = `Draft: ${goal.split('\n')[0]}`
    const draft = await call('orch.assign', { agent: first, instruction })
    const id = (draft as OrchReceipt).result?.stepId
    await call('orch.assign', {
      ...{ agent: second, instruction: 'Review the draft and list problems.' },
      ...(typeof id === 'string' ? { after: [id] } : {}),
    })
    await call('orch.note', { text: 'Plan recorded: draft, then review.' })
    return 'I planned two steps and handed them out.'
  }
  if (steps.some(({ status }) => OPEN.includes(status))) return 'Waiting for the steps in progress.'
  const bad = steps.filter(({ status }) => BAD.includes(status)).length
  await call('orch.finish', {
    outcome: bad ? 'partial' : 'success',
    summary: bad ? `Finished with ${bad} step(s) not done.` : 'All steps are done.',
  })
  return bad ? 'Finished with some steps not done.' : 'Everything is done.'
}

let commands = 0

/** What a turn of the job does; undefined: what the team says otherwise. */
export function leadPlayer(
  orchestrator: () => Pick<Orchestrator, 'handleTool'>,
  { script = planTwoSteps, stepReply, holdStep }: LeadOptions = {},
): (run: Begun) => Promise<Played | undefined> {
  const lost = new Map<string, number>()
  return async (run) => {
    const { capability, agentId, input } = run
    if (capability !== undefined) {
      const call: LeadTurn['call'] = async (
        tool,
        args = {},
        commandId = `scripted-${++commands}`,
      ) => {
        const out = await orchestrator().handleTool(agentId, tool, {
          ...{ capability, commandId },
          ...args,
        })
        // A model takes its time before the next call, so what this one set off has begun by then.
        await new Promise((resolve) => setImmediate(resolve))
        return out.kind === 'receipt'
          ? out.receipt
          : { status: 'unauthorized', message: out.message }
      }
      const text = await script({ input, capability, ...readInput(input), call })
      return text ? { text } : undefined
    }
    if (holdStep ? holdStep(run) : input.includes('[fake:hold]')) return { hold: true }
    if (input.includes('[fake:fail]')) return { fail: true }
    // `[fake:lose:N]`: the first N turns of this step.
    const lose = /\[fake:lose(?::(\d+))?\]/.exec(input)
    if (lose) {
      const node = /\((\S+): [^)]*\) of a workflow run \(([^)]+)\)/.exec(input)
      const key = node?.slice(1).join('@') ?? agentId
      const seen = (lost.get(key) ?? 0) + 1
      lost.set(key, seen)
      if (seen <= Number(lose[1] ?? 1)) return { lose: true }
    }
    const verdict = /\[fake:verdict:(passed|changes_requested)\]/.exec(input)?.[1]
    if (verdict)
      return {
        text: `Reviewed.\n\`\`\`score-verdict\n${JSON.stringify({ verdict, reason: 'scripted' })}\n\`\`\``,
      }
    const text = stepReply?.(run)
    return text === undefined ? undefined : { text }
  }
}

/** The number in "This is lead turn N of at most M", or "This is lead turn N;" for a job that goes on until stopped. */
const turnNumber = (input: string): number =>
  Number(/This is lead turn (\d+)(?: of at most|;)/.exec(input)?.[1] ?? 0)

/** Picks a script by lead turn; turns without one just reply. */
export const byTurn =
  (scripts: Record<number, LeadScript>, fallback?: LeadScript): LeadScript =>
  async (turn) =>
    (scripts[turnNumber(turn.input)] ?? fallback)?.(turn)
