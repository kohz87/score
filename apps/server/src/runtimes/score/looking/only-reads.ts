import type { DatabaseSync } from 'node:sqlite'
import { lookOf, sourcesNow } from '../../../domain/looking/looks.ts'
import { mcpLevel, saysReadOnly } from '../../../domain/mcp-servers/tools.ts'
import type { Kind } from '../actions/words.ts'
import { sortCall } from '../actions/kinds.ts'
import type { ToolFacts } from '../tool-specs.ts'
import type { GateDecision } from '../tools/gate-rules.ts'
import type { CheckedCall, Place } from '../tools/types.ts'
import { carriesAddress, connectorReads } from './connector-reads.ts'

// What a turn that nobody watches may do: read, and nothing else (RT.U5-1, step C). The gate asks this at every call, from the
// database, so it holds whatever the model was offered and whatever words it read. The same answer decides what is offered.

/** Score's own tools that only read, and the source they belong to. 0155 holds the same list. */
const OWN_READS: ReadonlyMap<string, string> = new Map([
  ...'rooms.list tasks.list boards.list boards.read apps.list apps.read'
    .split(' ')
    .map((name) => [name, 'lists'] as const),
  ['knowledge.search', 'notes'],
  ['knowledge.read', 'notes'],
])

/** The source a call reads from; null: it is none of those that may run. */
export function sourceOf(call: CheckedCall): string | null {
  switch (call.tool) {
    case 'read_file':
    case 'search_files':
      return 'files'
    case 'own':
      return OWN_READS.get(call.name) ?? null
    case 'mcp':
      return `mcp:${call.serverId}`
    default:
      return null
  }
}

export const ONLY_READS =
  'While looking around you only read, and only what the person switched on. This isn’t part of it.'
const NO: GateDecision = { do: 'block', text: ONLY_READS }

/** Null: an ordinary run, which this says nothing about. `kinds`: what kind of action the call is (`sortCall`). */
export function whileLooking(
  sqlite: DatabaseSync,
  runId: string,
  decision: GateDecision,
  checked: CheckedCall,
  kindsOf: () => readonly Kind[],
): GateDecision | null {
  const look = lookOf(sqlite, runId)
  if (!look) return null
  const source = sourceOf(checked)
  const kinds = kindsOf()
  const reads =
    kinds.length > 0 &&
    kinds.every((kind) => kind === 'read') &&
    (checked.tool !== 'mcp' || (connectorReads(sqlite, checked) && !carriesAddress(checked.args)))
  // Whatever would ask counts as not there: nobody is here to answer.
  return decision.do === 'run' && reads && source !== null && sourcesNow(sqlite, look).has(source)
    ? decision
    : NO
}

/** Of the tools an agent has, those a turn that looks around is told about. */
export function readingFacts(
  sqlite: DatabaseSync,
  { runId, agentId, place }: { runId: string; agentId: string; place: Place },
  facts: ToolFacts,
): ToolFacts {
  const look = lookOf(sqlite, runId)
  const sources = look ? sourcesNow(sqlite, look) : new Set<string>()
  const files = sources.has('files')
  return {
    ...{ hasWorkspace: facts.hasWorkspace && files, sandboxReady: facts.sandboxReady && files },
    ...{ onlyReads: true, webFetch: false, webSearch: false, browser: false, pictures: false },
    own: facts.own.filter(({ name }) => sources.has(OWN_READS.get(name) ?? '')),
    mcp: facts.mcp.filter(({ serverId, name, address, toolDigest }) => {
      const call = { tool: 'mcp', serverId, name, address, toolDigest, args: {} } as const
      if (!sources.has(`mcp:${serverId}`) || mcpLevel(sqlite, agentId, call) !== 'run') return false
      if (!connectorReads(sqlite, call)) return false
      const says = { saysReadOnly: saysReadOnly(sqlite, call), outside: true }
      const { kinds } = sortCall(call, place, says)
      return kinds.length > 0 && kinds.every((kind) => kind === 'read')
    }),
  }
}
