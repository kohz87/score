import type { DatabaseSync } from 'node:sqlite'
import { checkCommand } from '../../domain/engine/command-check/check.ts'
import type { CommandCheck } from '../../domain/engine/command-check/types.ts'
import { mcpLevel } from '../../domain/mcp-servers/tools.ts'
import { readBaseline, readOverrides } from '../../domain/team-rules.ts'
import { hidesKeyInJson } from '../../redact-keys.ts'
import { redact } from '../../redact.ts'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import { whoSearches, type SearchNow } from '../../domain/web-search/setting.ts'
import { liveGrants } from './grants.ts'
import { shownCompletely } from './tools/card.ts'
import type { SearchPlace } from './tools/check-call.ts'
import type { BrowserFacts, GateFacts, SearchFacts } from './tools/gate-rules.ts'
import type { BrowserNow, CheckedCall, Place, SearchCall } from './tools/types.ts'

// What the gate decides on, read from the database at that moment. What isn't there is null or the stricter answer.

/** The agent's right to one of Score's own tools, from the switches of RT.R3-10; null when there is no such tool. */
export type OwnRight = (sqlite: DatabaseSync, agentId: string, tool: string) => GateFacts['own']

/** What Score knows of the desks (`browser-desks.ts`). It only answers: asking starts nothing. */
export interface BrowserSource {
  /** Why no browser can be used on this computer now, or not the shared one; null: one can. */
  unready(desk?: BrowserNow['desk'] | 'desktop'): string | null
  /** The browser this session uses, or the one that is named. */
  now(who: { agentId: string; sessionId: string }, desk?: BrowserNow['desk']): BrowserNow
}

/** What a web search goes through at this moment. */
export type SearchSource = (sqlite: DatabaseSync) => SearchNow

/** Who asks. A helper has no browser: there is one desk, and one drives it. */
export interface Asker {
  agentId: string
  sessionId: string
  helperId?: string | undefined
}

export interface Facts extends GateFacts {
  /** The approval behind each key of `grants`. */
  approvalOf: ReadonlyMap<string, string>
}

/** What a card can show. A key that JSON writes with a backslash is found by no redactor, so such a call is refused. */
export const shownOn = (call: CheckedCall, command: CommandCheck | null): GateFacts['shown'] =>
  call.tool !== 'shell' && hidesKeyInJson(call)
    ? { ok: false, why: 'hidden_text' }
    : shownCompletely(call, redact, command)

const NO_BROWSER = "This tool isn't available to you."
const SCREEN_OFF = 'This agent’s “Screen and browser” is off. A person can turn it on.'

function browserFacts(
  sqlite: DatabaseSync,
  call: Extract<CheckedCall, { tool: 'browser' }>,
  who: Asker,
  { home, source }: { home: Place; source: BrowserSource | undefined },
): BrowserFacts {
  const none = { home: home.sandbox, site: null, opened: false, element: null }
  if (!source || who.helperId !== undefined) return { ...none, unavailable: NO_BROWSER }
  if (!getScoreAgent(sqlite, who.agentId)?.screen) return { ...none, unavailable: SCREEN_OFF }
  const { site, opened, element } = source.now(who, call.desk)
  const { action } = call
  const seen = 'ref' in action ? element(action.ref) : null
  const same = seen?.site === call.site && 'ref' in action && seen.target === action.target
  return {
    ...{ home: home.sandbox, site, opened, unavailable: source.unready(call.desk) },
    element: !same ? null : seen.password ? 'password' : 'other',
  }
}

const DESKTOP_OFF = 'This agent’s “Linux desktop” is off. A person can turn it on.'
/** Why it has no Linux desktop now, or null. */
function noDesktop(sqlite: DatabaseSync, who: Asker, source: BrowserSource | undefined) {
  if (!source || who.helperId !== undefined) return NO_BROWSER
  return getScoreAgent(sqlite, who.agentId)?.desktop ? source.unready('desktop') : DESKTOP_OFF
}

export const SEARCH_OFF_HERE =
  'Web search is off for this agent. A person can turn it on on the agent’s page, under Tools.'

/** Where the words of a search go at this moment. */
export const placeOfSearch = (now: SearchNow): SearchPlace => {
  if (!now.on) return now
  const { origin } = now.row
  return now.by === 'model'
    ? { providerId: now.row.id, origin }
    : { service: now.row.service, origin }
}

/** Whether the call still goes where it was asked for. */
export function goesThere(call: SearchCall, now: SearchNow): boolean {
  const place = placeOfSearch(now)
  if ('problem' in place || place.origin !== call.origin) return false
  return 'service' in place ? place.service === call.service : place.providerId === call.providerId
}

function searchFacts(
  sqlite: DatabaseSync,
  call: SearchCall,
  { agentId }: Asker,
  source: SearchSource | undefined,
): SearchFacts | null {
  const now = source?.(sqlite)
  if (!now) return null
  const none = { same: false, about: '' }
  if (!now.on) return { ...none, unavailable: now.problem }
  if (!getScoreAgent(sqlite, agentId)?.webSearch) return { ...none, unavailable: SEARCH_OFF_HERE }
  const { label, cost } = whoSearches(now)
  return {
    unavailable: null,
    same: goesThere(call, now),
    about: `These words go to ${redact(label)}. ${cost}`,
  }
}

export function readFacts(
  sqlite: DatabaseSync,
  call: CheckedCall,
  who: Asker,
  ownRight: OwnRight,
  /** Where the agent works by its settings, and what is known of the desks. */
  desk: { home: Place; source: BrowserSource | undefined } | null = null,
  search?: SearchSource,
): Facts {
  const { mode, goAhead, never } = readBaseline(sqlite)
  const { withoutGoAhead, extraNever } = readOverrides(sqlite, who.agentId)
  const grants = liveGrants(sqlite, who.agentId, who.sessionId)
  const command = call.tool === 'shell' ? checkCommand(call.command) : null
  return {
    mode,
    never: [...never, ...extraNever],
    goAhead: new Set(goAhead.filter((key) => !withoutGoAhead.includes(key))),
    command,
    grants: new Set(grants.map((grant) => grant.grantKey)),
    approvalOf: new Map(grants.map((grant) => [grant.grantKey, grant.approvalId])),
    mcp: call.tool === 'mcp' ? mcpLevel(sqlite, who.agentId, call) : null,
    own: call.tool === 'own' ? ownRight(sqlite, who.agentId, call.name) : null,
    browser: call.tool === 'browser' && desk ? browserFacts(sqlite, call, who, desk) : null,
    desktop: call.tool === 'desktop' ? { unavailable: noDesktop(sqlite, who, desk?.source) } : null,
    search: call.tool === 'web_search' ? searchFacts(sqlite, call, who, search) : null,
    shown: shownOn(call, command),
  }
}
