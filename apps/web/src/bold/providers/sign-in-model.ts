import type {
  CodingAgent,
  CodingRuntimeInfo,
  CodingSignIn,
  CodingSignInOutcome,
} from '@score/contract'
import { programState, type EngineState } from './providers-model.ts'

// The words of Codex's sign-in with ChatGPT (RT.CX-1), in Settings and in Add an agent. Pure.

export const OUTCOME_TEXT: Readonly<Record<CodingSignInOutcome, string>> = {
  signed_in: 'Codex is signed in.',
  unconfirmed:
    'Codex finished, but Score couldn’t confirm that it is signed in. Check again, or run codex login status in a terminal.',
  cancelled: 'The sign-in was cancelled.',
  expired: 'The code ran out before it was used. Start again to get a new one.',
  refused:
    'OpenAI refused this sign-in. Allow device code login in ChatGPT’s security settings, then try again. In a company or school workspace, its admin has to allow it.',
  unrecognised:
    'Codex answered in a way Score doesn’t know. Sign in with codex login in a terminal.',
  failed:
    'Codex couldn’t finish the sign-in. Check this computer’s internet connection and try again, or sign in with codex login in a terminal.',
}

export const isInstalled = (info: Pick<CodingRuntimeInfo, 'state'> | undefined): boolean =>
  info?.state === 'ready' || info?.state === 'untested_version'

/** What the check found in the installed version, from the agents that use it; null when it found nothing or never looked. */
export const programProblem = (
  info: CodingRuntimeInfo | undefined,
  agents: readonly Pick<CodingAgent, 'runtime' | 'cli'>[] | undefined,
): string | null =>
  info?.state === 'untested_version'
    ? (agents?.find((one) => one.cli.version === info.version && one.runtime === info.runtime)?.cli
        .problem ?? null)
    : null

export const CHECKING: EngineState = { text: 'Checking…', tone: 'ok' }

/** The chip of a program that signs in itself: whether it is there and can run comes first, then whether it is signed in. */
export function signInState(
  info: Pick<CodingRuntimeInfo, 'state'> | undefined,
  signIn: CodingSignIn | undefined,
  pending: boolean,
  problem: string | null = null,
): EngineState {
  if (!info || !isInstalled(info)) return programState(info)
  if (problem !== null) return { text: 'Can’t run', tone: 'warn' }
  if (pending) return CHECKING
  if (signIn?.run && signIn.run.state !== 'ended') return { text: 'Signing in…', tone: 'warn' }
  switch (signIn?.status) {
    case 'signed_in':
      return info.state === 'ready' ? { text: 'Signed in', tone: 'ok' } : programState(info)
    case 'signed_out':
      return { text: 'Not signed in', tone: 'warn' }
    case 'unknown':
    case undefined:
      return { text: 'Couldn’t check', tone: 'warn' }
  }
}

export function validFor(secondsLeft: number | null): string | null {
  if (secondsLeft === null) return null
  if (secondsLeft === 0) return 'The code has run out.'
  const minutes = Math.ceil(secondsLeft / 60)
  return `The code is valid for ${minutes === 1 ? 'less than a minute' : `about ${minutes} minutes`}.`
}
