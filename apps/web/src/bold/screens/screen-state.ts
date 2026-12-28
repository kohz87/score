import type { AgentSummary, BotScreenStatus } from '@score/contract'
import { agentCan, isCodingProgram } from '../agent-page/engine-sections.ts'
import { agentScreenSwitchLink, boldSettingsSectionLink } from '../bold-links.ts'
import type { LiveScreen } from './use-live-screen.ts'

// What a screen of Score's own says when there is no live picture, each time with what to do about it (RT.R6-9). Hermes'
// desktops keep their own words (`liveNote`).

/**
 * Whether the screen is one of Score's own desks. A coding agent has one only while its "Browser" is on (decision 249); without
 * it the server says no more than that there is nothing to show.
 */
export const isOwnScreen = (
  agent: Pick<AgentSummary, 'engine' | 'runtime'>,
  status: BotScreenStatus | undefined | null,
): boolean =>
  agentCan(agent, 'ownProviders') ||
  (isCodingProgram(agent) && status != null && !(status.state === 'unavailable' && !status.why))

export type ScreenKind = 'browser' | 'desktop'
/** What is seen on it, in its name: a coding agent has a browser and nothing else. */
export const screenKind = (agent: Pick<AgentSummary, 'engine' | 'runtime'>): ScreenKind =>
  isCodingProgram(agent) ? 'browser' : 'desktop'

export type ScreenWords = {
  text: string
  link?: { to: string; label: string }
  /** `show`: bring the hidden picture back. `again`: let it start once more after it ended three times. */
  act?: 'show' | 'again'
}

const COMPUTER = { to: boldSettingsSectionLink('computer'), label: 'Open Settings › Computer' }

/** `agent`: whose screen it is, `works` when it only shows the app of long work; null for the shared browser. Null while there is a picture, or while nobody knows yet. */
export function screenWords(
  { status, failed, hidden }: Pick<LiveScreen, 'status' | 'failed' | 'hidden'>,
  agent: { id: string; name: string; works?: boolean } | null,
): ScreenWords | null {
  if (hidden) return { text: 'The live picture is hidden.', act: 'show' }
  if (!status) return failed ? { text: 'Score can’t read this screen now. It keeps trying.' } : null
  if (status.state === 'off') {
    if (status.starting) return { text: status.reason ?? 'It is starting…' }
    if (agent?.works)
      return {
        text: `Nobody works here now. The app comes when ${agent.name} looks at it in long work.`,
      }
    return {
      text: agent
        ? `Off. It turns on when ${agent.name} needs it.`
        : 'Nobody uses it now. It starts when an agent needs it, or when you open it.',
    }
  }
  if (status.state !== 'unavailable') return null
  const text = status.reason ?? 'Score can’t show this screen.'
  if (status.why === 'switched_off' && agent)
    return {
      text: `${agent.name} has no screen: “Screen and browser” is off.`,
      link: { to: agentScreenSwitchLink(agent.id), label: `Turn it on for ${agent.name}` },
    }
  if (status.why === 'not_ready') return { text, link: COMPUTER }
  if (status.why === 'failed') return { text, act: 'again' }
  return { text }
}

/** The line of a screen's card. */
export function cardLine(status: BotScreenStatus | undefined, name: string): string | null {
  if (status?.state === 'running') return status.address ? shortAddress(status.address) : null
  if (status?.state === 'off')
    return status.starting ? 'Starting…' : `Turns on when ${name} needs it`
  if (status?.why === 'not_ready') return 'Not ready on this computer'
  if (status?.why === 'failed') return 'It ended three times'
  return null
}

/** Host and path as a person reads them; the scheme only where it isn't the safe one. */
export function addressParts(address: string): { host: string; path: string } | null {
  const url = URL.parse(address)
  if (!url || !/^https?:$/.test(url.protocol)) return null
  return {
    host: url.protocol === 'https:' ? url.host : url.origin,
    path: url.pathname === '/' ? '' : url.pathname,
  }
}
export function shortAddress(address: string): string | null {
  const parts = addressParts(address)
  return parts && parts.host + parts.path
}
