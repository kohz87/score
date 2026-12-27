import type { DatabaseSync } from 'node:sqlite'
import type { ContextPart, ContextPartKind, SessionContextReading } from '@score/contract'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import {
  estimateTokens,
  fitHistory,
  historyBytes,
  outputLimit,
  requestTokens,
  specBytes,
  type Pictured,
} from './context.ts'
import { buildSystem, type SystemTexts } from './prompt.ts'
import { pairTools } from './tool-pairs.ts'
import { heldPictures } from './pictures.ts'
import { liveEntries, type SessionKey } from './transcript.ts'
import type { Entry, ToolSpec } from './types.ts'

const LABELS: Record<ContextPartKind, string> = {
  system_prompt: 'System prompt',
  rules: 'Instructions and rules',
  skills: 'Skills',
  memory: 'Memory',
  subagent_definitions: 'Helpers',
  tool_definitions: 'Tool definitions',
  mcp: 'MCP tools',
  conversation: 'Messages',
}

/**
 * How full the context of a session is (RT-runtime.md 8.2): the size of the request that its next turn sends, without the new
 * message. It is built with the functions of a turn, so the meter can't count another request than the one that is sent.
 * `system` and `tools` are what a turn that starts now would get. Null: this agent has said nothing here yet.
 */
export function sessionContextOf(
  sqlite: DatabaseSync,
  facts: SessionKey & {
    /** Null: not known. */
    window: number | null
    system: SystemTexts
    tools: readonly ToolSpec[]
  } & Pick<Pictured, 'pictures' | 'kind'>,
): SessionContextReading | null {
  const { agentId, sessionId, window } = facts
  const session = sqlite
    .prepare('SELECT 1 FROM score_sessions WHERE agent_id = ? AND session_id = ?')
    .get(agentId, sessionId)
  if (!session) return null

  const share = historyBytes([{ windowTokens: window }])
  // No run has this id, so every entry is an earlier one.
  const { entries } = liveEntries(sqlite, facts, '', share)
  const model = getScoreAgent(sqlite, agentId)?.model
  const held = model && heldPictures(sqlite, { agentId, sessionId, runId: '', turnId: '' }, model)
  const { messages } = fitHistory({
    // As the loop calls it: what is left out here must be what is left out there.
    ...{ system: buildSystem(facts.system), history: entries, input: '', windowTokens: window },
    ...{ maxOutputTokens: outputLimit(window), drop: 'none' },
    toolBytes: specBytes(facts.tools),
    ...{ pictures: facts.pictures === true, kind: facts.kind, ...(held ? { held } : {}) },
  })
  const parts = partsOf(facts.system, facts.tools, messages)
  const estimate = parts.reduce((sum, part) => sum + part.tokens, 0)
  const reported = reportedOf(sqlite, facts, entries)
  return {
    // The contract's word for a window that isn't known.
    window: window ?? 0,
    used: reported ?? estimate,
    model: model?.model ?? '',
    source: reported === null ? 'local_estimate' : 'provider_usage_plus_estimate',
    // The share of the window that a request may fill, by the same rule.
    autoCompactAt: share === null || share < 3 ? null : share / 3,
    parts,
  }
}

/** The parts in the order of the request. Each is what it adds to the estimate, so together they are the estimate. */
function partsOf(
  system: SystemTexts,
  tools: readonly ToolSpec[],
  messages: Parameters<typeof requestTokens>[1],
): ContextPart[] {
  const parts: ContextPart[] = []
  let before = 0
  const upTo = (kind: ContextPartKind, tokens: number) => {
    if (tokens > before) parts.push({ kind, label: LABELS[kind], tokens: tokens - before })
    before = tokens
  }
  const bytesOf = (text: string) => Buffer.byteLength(text)
  const none = { instructions: '', rules: null, skills: '', memory: '', helpers: '' }
  const { instructions, rules = null, skills = '', memory = '' } = system
  // The sections stand in this order, so each text begins with the one before it.
  const steps: [ContextPartKind, SystemTexts][] = [
    ['system_prompt', { ...system, ...none }],
    ['rules', { ...system, ...none, instructions, rules }],
    ['skills', { ...system, ...none, instructions, rules, skills }],
    ['memory', { ...system, ...none, instructions, rules, skills, memory }],
    ['subagent_definitions', system],
  ]
  for (const [kind, texts] of steps) upTo(kind, estimateTokens(bytesOf(buildSystem(texts))))

  // `modelName` gives the tools of outside servers this beginning, and none of Score's own has it.
  const foreign = ({ name }: ToolSpec) => name.startsWith('mcp_')
  const written = (specs: readonly ToolSpec[]) => specs.map((spec) => JSON.stringify(spec)).join('')
  const own = buildSystem(system) + written(tools.filter((tool) => !foreign(tool)))
  upTo('tool_definitions', estimateTokens(bytesOf(own)))
  const all = own + written(tools.filter(foreign))
  upTo('mcp', estimateTokens(bytesOf(all)))
  upTo('conversation', requestTokens(all, messages))
  return parts
}

/**
 * What the last good call reported, and the estimate of what came after it. Null when it reported nothing, or when something
 * was taken back or summarised since: then the number is about another text.
 */
function reportedOf(
  sqlite: DatabaseSync,
  { agentId, sessionId }: SessionKey,
  entries: readonly Entry[],
): number | null {
  const last = sqlite
    .prepare(
      `SELECT e.seq, c.input_tokens AS input FROM score_entries e JOIN model_calls c ON c.run_id = e.run_id AND c.n = e.step
       WHERE e.agent_id = ? AND e.session_id = ? AND e.role = 'assistant' AND c.purpose = 'turn' AND c.outcome = 'ok'
       ORDER BY e.seq DESC LIMIT 1`,
    )
    .get(agentId, sessionId) as { seq: number; input: number | null } | undefined
  if (!last || last.input === null || !entries.some((entry) => entry.seq === last.seq)) return null
  const changed = sqlite
    .prepare(
      `SELECT 1 FROM score_entries WHERE agent_id = ? AND session_id = ? AND seq >= ?
         AND (rewound_at IS NOT NULL OR role = 'summary') LIMIT 1`,
    )
    .get(agentId, sessionId, last.seq)
  if (changed) return null
  const since = entries.filter((entry) => entry.seq >= last.seq && entry.standsFor === undefined)
  return last.input + requestTokens('', pairTools(since))
}
