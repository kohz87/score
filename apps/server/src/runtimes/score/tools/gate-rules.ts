import type { CommandCheck } from '../../../domain/engine/command-check/types.ts'
import { NOT_SHOWN_TEXT, type Shown } from './card.ts'
import { callDigest, canonicalJson, placeFields, sha256 } from './digest.ts'
import { ALWAYS_ASK, coversOneCommand } from './grant-scope.ts'
import { hostKeyOf, unsecuredOf } from './host-key.ts'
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
  mcp: 'run' | 'ask' | 'off' | 'unknown' | 'sign_in' | null
  /** The agent's right to one of Score's own tools. */
  own: 'allowed' | 'not_allowed' | null
  /** For a browser call only. Without it none runs. */
  browser?: BrowserFacts | null
  /** For a web search only. Without it none runs. */
  search?: SearchFacts | null
  /** For a call to the Linux desktop only: why this agent has none now, or null. Without it none runs. */
  desktop?: { unavailable: string | null } | null
  shown: Shown
}

/** What counts for a web search, read at this moment. */
export interface SearchFacts {
  /** Why this agent can't search now, for the agent; null: it can. */
  unavailable: string | null
  /** The connection of the call is still the one that is chosen. */
  same: boolean
  /** Where the words go and what it costs, for the card. */
  about: string
}

/** What counts at a desk, read at this moment. */
export interface BrowserFacts {
  /** Why this agent has no browser now, for the agent; null: it has one. */
  unavailable: string | null
  /** Where the agent's other tools run: a page allowed for `web_fetch` there is allowed in its own browser too. */
  home: Place['sandbox']
  /** `hostKeyOf` of the page the desk shows. */
  site: string | null
  /** Whether this session opened that site there itself, with a permission. */
  opened: boolean
  /** The element the call names. Null: the last reading has it no longer, or by another name. */
  element: 'password' | 'other' | null
}

/** What a yes can cover. `once`: this call and no other. `this`: the very same call, in this session. `programs`: whatever runs these. */
export type Covers = 'usual' | 'this' | 'once' | { programs: readonly string[] }

export type GateDecision =
  | { do: 'run'; by: 'table' | 'off' | 'go_ahead' | 'profile' | 'grant'; grantKey?: string }
  /** `rule`: a rule of the person for the main agent forbids it. */
  | { do: 'block'; text: string; rule?: true }
  | { do: 'error'; text: string }
  | {
      do: 'ask'
      reason: string
      keys: readonly string[]
      grantKey: string
      covers?: Covers
    }

/** The description of an approval is cut at 2 KB; a reason near that would lose some of its warnings. */
const REASON_MAX_BYTES = 1500

const run = (by: Extract<GateDecision, { do: 'run' }>['by']): GateDecision => ({ do: 'run', by })
const error = (text: string): GateDecision => ({ do: 'error', text })
const UNCHECKED = "Score couldn't check this call, so it didn't run it."
const NOT_AVAILABLE = "This tool isn't available to you."
/** Word for word what the connector's own tool says (`MCP_SAID` in net/mcp-client.ts): nothing here reaches the network. */
const SIGN_IN_AGAIN =
  'Sign in again: a person does that on the Connectors page. Until then this tool does nothing.'
const NO_FOLDER = 'This agent has no folder, so it can run no commands and open no files.'
/** Places only a call for a screen has, and it has no other. */
const DESKS: readonly Place['sandbox'][] = ['desk', 'shared-desk']
export const TYPES_PASSWORD =
  'Only a person can type a password. Ask them to take over this screen.'
export const SEARCH_MOVED = 'The connection for web search was changed. Search again.'
export const OPEN_FIRST = 'Open this page first.'
export const PAGE_CHANGED = 'The page has changed. Read it again.'
const ON_SCREEN: readonly CheckedCall['tool'][] = ['browser', 'desktop']
const IN_FOLDER: readonly CheckedCall['tool'][] = [
  'shell',
  'read_file',
  'search_files',
  'write_file',
  'edit_file',
]

/** `*` is any text, `?` any one character. It walks instead of using an expression, whose time could explode. */
export function globMatches(glob: readonly string[], text: readonly string[]): boolean {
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

/**
 * What a grant "for this session" is kept under. It holds the place, so a grant never fits another one. `home`: where the
 * agent's other tools run. A site opened in its own browser is kept as `web_fetch` would keep it, so it is asked about once.
 */
export function grantKey(
  call: CheckedCall,
  place: Place,
  keys: readonly string[],
  home: Place['sandbox'] | null = null,
): string {
  const key = (
    kind: 'digest' | 'keys' | 'host' | 'mcp' | 'shared-host' | 'act' | 'search',
    value: unknown,
  ) => sha256(canonicalJson({ kind, value, ...placeFields(place) }))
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
    case 'web_search':
      return key(
        'search',
        call.service
          ? { service: call.service, origin: call.origin }
          : { providerId: call.providerId, origin: call.origin },
      )
    case 'mcp': {
      const { serverId, address, name, toolDigest } = call
      return key('mcp', { serverId, address, name, toolDigest })
    }
    case 'read_file':
    case 'search_files':
    case 'write_file':
    case 'edit_file':
    case 'own':
    case 'desktop':
      return key('digest', callDigest(call, place))
    case 'browser': {
      const { action, desk, site } = call
      switch (action.do) {
        case 'open':
          if (desk === 'shared') return key('shared-host', site)
          if (home === null)
            throw new Error('A grant for a page needs to know where its agent works')
          return sha256(
            canonicalJson({
              kind: 'host',
              value: site,
              ...placeFields({ ...place, sandbox: home }),
            }),
          )
        case 'click':
        case 'type':
        case 'key':
          return key('act', { desk, site })
        case 'read':
        case 'look':
        case 'back':
        case 'scroll':
        case 'close':
          return key('digest', callDigest(call, place))
      }
    }
  }
}

/** Of the very same call at the same place, whatever its warnings. */
export const exactKey = (call: CheckedCall, place: Place): string =>
  sha256(canonicalJson({ kind: 'digest', value: callDigest(call, place), ...placeFields(place) }))

/** Of every command that runs these programs there: `npm test`, `python3`. */
export const programsKey = (programs: readonly string[], place: Place): string =>
  sha256(canonicalJson({ kind: 'programs', value: sorted(programs), ...placeFields(place) }))

function askOrGrant(
  call: CheckedCall,
  place: Place,
  facts: GateFacts,
  reason: string,
  keys: readonly string[] = [],
): GateDecision {
  const home = facts.browser?.home ?? null
  const granted = grantKey(call, place, keys, home)
  if (facts.grants.has(granted)) return { do: 'run', by: 'grant', grantKey: granted }
  // What was allowed for a site on http counts when it is on https now.
  const before = call.tool === 'browser' ? unsecuredOf(call.site) : null
  if (call.tool === 'browser' && before !== null) {
    const older = grantKey({ ...call, site: before }, place, keys, home)
    if (facts.grants.has(older)) return { do: 'run', by: 'grant', grantKey: older }
  }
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

function decideBrowser(
  call: Extract<CheckedCall, { tool: 'browser' }>,
  place: Place,
  facts: GateFacts,
): GateDecision {
  const { action, desk, site } = call
  const now = facts.browser
  if (!now || place.sandbox !== (desk === 'own' ? 'desk' : 'shared-desk')) return error(UNCHECKED)
  if (now.unavailable !== null) return error(now.unavailable)
  // The shared browser holds the person's sign-ins: it asks in `off` too.
  const off = desk === 'own' && facts.mode === 'off'
  const mayUse = desk === 'own' || now.opened
  switch (action.do) {
    case 'close':
      return run('table')
    case 'read':
    case 'look':
    case 'back':
    case 'scroll':
      return mayUse ? run('table') : error(OPEN_FIRST)
    case 'open':
      if (hostKeyOf(action.url) !== site) return error(UNCHECKED)
      if (off) return run('off')
      return askOrGrant(
        call,
        place,
        facts,
        desk === 'own'
          ? 'Also loads from the sites that page uses.'
          : 'You may be signed in there. Also loads from the sites that page uses.',
      )
    case 'click':
    case 'type':
    case 'key':
      if (action.do === 'type' && now.element === 'password') return error(TYPES_PASSWORD)
      if (!mayUse) return error(OPEN_FIRST)
      if (now.site !== site || (action.do !== 'key' && now.element === null))
        return error(PAGE_CHANGED)
      if (off) return run('off')
      return askOrGrant(call, place, facts, 'Score can’t tell what a page does with it.')
  }
}

/** The first row that fits decides. `smart` is `manual`: Score has no judge of its own. */
export function decide(call: CheckedCall, place: Place, facts: GateFacts): GateDecision {
  // A command at a desk would otherwise be judged as one on this computer.
  if (DESKS.includes(place.sandbox) !== ON_SCREEN.includes(call.tool)) return error(UNCHECKED)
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
    case 'browser':
      return decideBrowser(call, place, facts)
    // It asks nobody: its box has no network, no sign-in and none of the agent's files, so what is done there stays there.
    case 'desktop': {
      if (!facts.desktop || place.sandbox !== 'desk') return error(UNCHECKED)
      const { unavailable } = facts.desktop
      return unavailable === null ? run('table') : error(unavailable)
    }
    case 'web_fetch':
      if (hostKeyOf(call.url) === null) return error(UNCHECKED)
      if (facts.mode === 'off') return run('off')
      return askOrGrant(
        call,
        place,
        facts,
        'The first page of this host in this session asks first.',
      )
    case 'web_search': {
      const { search } = facts
      if (!search) return error(UNCHECKED)
      if (search.unavailable !== null) return error(search.unavailable)
      if (!search.same) return error(SEARCH_MOVED)
      if (facts.mode === 'off') return run('off')
      return askOrGrant(
        call,
        place,
        facts,
        `The first web search in this session asks first. ${search.about}`,
      )
    }
    case 'mcp':
      if (facts.mcp === 'run') return run('profile')
      if (facts.mcp === 'sign_in') return error(SIGN_IN_AGAIN)
      if (facts.mcp !== 'ask') return error(facts.mcp === 'off' ? NOT_AVAILABLE : UNCHECKED)
      return askOrGrant(call, place, facts, 'This tool of an outside server asks first.')
  }
}
