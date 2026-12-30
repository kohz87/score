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

export type ScreenKind = 'browser' | 'desktop' | 'screen'
/**
 * What is seen on it, in its name. An agent of Score's or a coding one has a browser or a Linux desktop (decision 263), as the
 * server says; until that is known, or while it has neither, it is only a screen. The others are Hermes', with their desktop.
 */
export function screenKind(
  agent: Pick<AgentSummary, 'engine' | 'runtime'>,
  status: Pick<BotScreenStatus, 'kind' | 'state'> | undefined | null,
): ScreenKind {
  const coding = isCodingProgram(agent)
  if (!coding && !agentCan(agent, 'ownProviders')) return 'desktop'
  if (status?.kind) return status.kind
  // A server that doesn't say so yet knew only browsers.
  return status && status.state !== 'unavailable' ? 'browser' : 'screen'
}

/** What stands under a live picture: what it is, and where it ends. */
export function pictureNote(kind: ScreenKind, works: boolean): string | null {
  if (kind === 'desktop' && works)
    return 'A Linux desktop in a box of its own, with the work’s own copy of the app. Other sites are closed.'
  if (kind === 'desktop')
    return 'A Linux desktop in a box of its own, without your files and sign-ins.'
  return works ? 'This is the work’s own copy of the app. Other sites are closed.' : null
}

export type ScreenWords = {
  text: string
  link?: { to: string; label: string }
  /** `show`: bring the hidden picture back. `again`: let it start once more after it ended three times. */
  act?: 'show' | 'again'
}

const COMPUTER = { to: boldSettingsSectionLink('computer'), label: 'Open Settings › Computer' }

/** `agent`: whose screen it is, `works` when it only shows the app of long work, `working` while it has a run under way; null for the shared browser. Null while there is a picture, or while nobody knows yet. */
export function screenWords(
  { status, failed, hidden }: Pick<LiveScreen, 'status' | 'failed' | 'hidden'>,
  agent: { id: string; name: string; works?: boolean; working?: boolean } | null,
): ScreenWords | null {
  if (hidden) return { text: 'The live picture is hidden.', act: 'show' }
  if (!status) return failed ? { text: 'Score can’t read this screen now. It keeps trying.' } : null
  if (status.state === 'off') {
    if (status.starting) return { text: status.reason ?? 'It is starting…' }
    if (agent?.works)
      return {
        text: `${agent.working ? 'Off' : 'Nobody works here now'}. The app comes when ${agent.name} looks at it in long work.`,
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
      text: `${agent.name} has no screen: “Browser” and “Desktop” are off.`,
      link: { to: agentScreenSwitchLink(agent.id), label: `Turn one on for ${agent.name}` },
    }
  if (status.why === 'not_ready') return { text, link: COMPUTER }
  if (status.why === 'failed') return { text, act: 'again' }
  return { text }
}

/**
 * What the opened screen says in place of "Watching" when nothing can be watched there; null: there is something, or nobody knows yet.
 * `own`: a screen of Score's (`isOwnScreen`).
 */
export function offWord(
  live: Pick<LiveScreen, 'status' | 'failed' | 'hidden'> | undefined,
  own: boolean,
): 'starting' | 'off' | 'not shown' | null {
  // Put away by the person: it may well run.
  if (!live || live.hidden) return null
  const { status, failed } = live
  if (status?.starting) return 'starting'
  if (status ? status.state === 'off' || (own && status.state === 'unavailable') : own && failed)
    return 'off'
  if (status ? status.state === 'sandboxed' || status.state === 'unavailable' : failed)
    return 'not shown'
  return null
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
