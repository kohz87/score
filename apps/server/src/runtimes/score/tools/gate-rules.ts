import type { CommandCheck } from '../../../domain/engine/command-check/types.ts'
import { NOT_SHOWN_TEXT, type Shown } from './card.ts'
import { callDigest, canonicalJson, placeFields, sha256 } from './digest.ts'
import { ALWAYS_ASK, coversOneCommand } from './grant-scope.ts'
import { hostKeyOf } from './host-key.ts'
import type { CheckedCall, Place } from './types.ts'

// The table of RT-runtime.md 7.2: run, block, error or ask. Everything it needs is handed in, so the same call with the same
// facts always gets the same answer. Reading the facts, waiting and starting are the gate's (RT.R3-7).

export interface GateFacts {
  mode: 'manual' | 'smart' | 'off'
  /** The team's and the agent's own Never rules. */
  never: readonly string[]
  /** The team's list minus what the agent took back. */
  goAhead: ReadonlySet<string>
  /** For the shell only. Null: it wasn't checked. */
  command: CommandCheck | null
  /** The live grant keys of this session. */
  grants: ReadonlySet<string>
  mcp: 'run' | 'ask' | 'off' | 'unknown' | null
  /** The agent's right to one of Score's own tools. */
  own: 'allowed' | 'not_allowed' | null
  shown: Shown
}

export type GateDecision =
  | { do: 'run'; by: 'table' | 'off' | 'go_ahead' | 'profile' | 'grant'; grantKey?: string }
  | { do: 'block'; text: string }
  | { do: 'error'; text: string }
  | { do: 'ask'; reason: string; keys: readonly string[]; grantKey: string }

/** The description of an approval is cut at 2 KB; a reason near that would lose some of its warnings. */
const REASON_MAX_BYTES = 1500

const run = (by: Extract<GateDecision, { do: 'run' }>['by']): GateDecision => ({ do: 'run', by })
const error = (text: string): GateDecision => ({ do: 'error', text })
const UNCHECKED = "Score couldn't check this call, so it didn't run it."
const NOT_AVAILABLE = "This tool isn't available to you."
const NO_FOLDER = 'This agent has no folder, so it can run no commands and open no files.'
/** Places only a browser call has, and it has no other. */
const DESKS: readonly Place['sandbox'][] = ['desk', 'shared-desk']
const IN_FOLDER: readonly CheckedCall['tool'][] = [
  'shell',
  'read_file',
  'search_files',
  'write_file',
  'edit_file',
]

/** `*` is any text, `?` any one character. It walks instead of using an expression, whose time could explode. */
function globMatches(glob: readonly string[], text: readonly string[]): boolean {
  let g = 0
  let t = 0
  let star = -1
  let from = 0
  while (t < text.length) {
    if (glob[g] === '*') {
      star = g
      from = t
      g += 1
    } else if (g < glob.length && (glob[g] === '?' || glob[g] === text[t])) {
      g += 1
      t += 1
    } else if (star >= 0) {
      g = star + 1
      from += 1
      t = from
    } else return false
  }
  while (glob[g] === '*') g += 1
  return g === glob.length
}

const letters = (text: string): string[] => [...text.toLowerCase()]
const oneSpaced = (text: string): string => text.trim().replace(/\s+/g, ' ')

/** Each as written and with its blanks made one. These rules only ever block, so the wider reading counts. */
function neverMatches(rules: readonly string[], commands: readonly string[]): boolean {
  if (!rules.length) return false
  const texts = [...new Set(commands.flatMap((text) => [text, oneSpaced(text)]))].map(letters)
  return rules.some((rule) => {
    const spaced = oneSpaced(rule)
    // A set of letters in brackets may be meant as one of them or as written.
    const globs = [...new Set([rule, spaced, spaced.replace(/\[[^\]]+\]/g, '?')])].map(letters)
    return texts.some((text) => globs.some((glob) => globMatches(glob, text)))
  })
}

const sorted = (keys: readonly string[]): string[] => [...new Set(keys)].sort()

/** What a grant "for this session" is kept under. It holds the place, so a grant never fits another one. */
export function grantKey(call: CheckedCall, place: Place, keys: readonly string[]): string {
  const key = (kind: 'digest' | 'keys' | 'host' | 'mcp', value: unknown) =>
    sha256(canonicalJson({ kind, value, ...placeFields(place) }))
  switch (call.tool) {
    case 'shell':
      if (place.sandbox !== 'docker') return key('digest', callDigest(call, place))
      if (!keys.length) throw new Error('A grant for a sandboxed command names its warnings')
      if (coversOneCommand(keys)) return key('digest', callDigest(call, place))
      return key('keys', sorted(keys))
    case 'web_fetch': {
      const host = hostKeyOf(call.url)
      if (host === null) throw new Error('A grant for a page needs its host')
      return key('host', host)
    }
    case 'mcp': {
      const { serverId, address, name, toolDigest } = call
      return key('mcp', { serverId, address, name, toolDigest })
    }
    case 'read_file':
    case 'search_files':
    case 'write_file':
    case 'edit_file':
    case 'own':
    case 'browser':
      return key('digest', callDigest(call, place))
  }
}

function askOrGrant(
  call: CheckedCall,
  place: Place,
  facts: GateFacts,
  reason: string,
  keys: readonly string[] = [],
): GateDecision {
  const granted = grantKey(call, place, keys)
  if (facts.grants.has(granted)) return { do: 'run', by: 'grant', grantKey: granted }
  if (!facts.shown.ok) return error(NOT_SHOWN_TEXT[facts.shown.why])
  if (Buffer.byteLength(reason) > REASON_MAX_BYTES) return error(NOT_SHOWN_TEXT.too_long)
  return { do: 'ask', reason, keys, grantKey: granted }
}

function decideShell(
  call: Extract<CheckedCall, { tool: 'shell' }>,
  place: Place,
  facts: GateFacts,
): GateDecision {
  const { command, mode } = facts
  const parts = command && command.kind !== 'blocked' ? command.parts : []
  if (neverMatches(facts.never, [call.command, ...parts]))
    return { do: 'block', text: "This is on the team's Never list." }
  if (command?.kind === 'blocked') return { do: 'block', text: 'Score never runs this command.' }
  // A match that names nothing is a broken check: "every key is allowed" would be true of it.
  if (!command || (command.kind === 'match' && !command.keys.length)) return error(UNCHECKED)
  // The reading stopped, so a Never rule may fit a command nobody saw.
  if (command.kind === 'match' && command.partial && facts.never.length) return error(UNCHECKED)
  const keys = command.kind === 'match' ? sorted(command.keys) : []
  const warnings = keys.length ? `Warnings: ${keys.join('; ')}.` : ''
  const off = mode === 'off' && !keys.some((key) => ALWAYS_ASK.includes(key))
  if (place.sandbox === 'docker') {
    if (!keys.length) return run('table')
    if (keys.every((key) => facts.goAhead.has(key))) return run('go_ahead')
    if (off) return run('off')
    return askOrGrant(call, place, facts, warnings, keys)
  }
  if (off) return run('off')
  const reason = `Each new command on this computer asks first. ${warnings}`.trim()
  return askOrGrant(call, place, facts, reason, keys)
}

/** The first row that fits decides. `smart` is `manual`: Score has no judge of its own. */
export function decide(call: CheckedCall, place: Place, facts: GateFacts): GateDecision {
  // A command at a desk would otherwise be judged as one on this computer.
  if (DESKS.includes(place.sandbox) !== (call.tool === 'browser')) return error(UNCHECKED)
  if (place.folder === '' && IN_FOLDER.includes(call.tool)) return error(NO_FOLDER)
  switch (call.tool) {
    case 'shell':
      return decideShell(call, place, facts)
    case 'read_file':
    case 'search_files':
    case 'write_file':
    case 'edit_file':
      return run('table')
    case 'own':
      return facts.own === 'allowed' ? run('table') : error(NOT_AVAILABLE)
    // Until RT.R6-6.
    case 'browser':
      return error(NOT_AVAILABLE)
    case 'web_fetch':
      if (hostKeyOf(call.url) === null) return error(UNCHECKED)
      if (facts.mode === 'off') return run('off')
      return askOrGrant(
        call,
        place,
        facts,
        'The first page of this host in this session asks first.',
      )
    case 'mcp':
      if (facts.mcp === 'run') return run('profile')
      if (facts.mcp !== 'ask') return error(facts.mcp === 'off' ? NOT_AVAILABLE : UNCHECKED)
      return askOrGrant(call, place, facts, 'This tool of an outside server asks first.')
  }
}
