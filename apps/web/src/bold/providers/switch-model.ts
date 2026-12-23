import type { SwitchedCodingRuntime } from '@score/contract'

/** The words of a coding program that is off until a person turns it on (RT.CC-1, RT.CC-2). */
export const SWITCH_WORDS: Readonly<
  Record<
    SwitchedCodingRuntime,
    { label: string; how: string; about: string; signIn: string; plan: string }
  >
> = {
  'claude-code': {
    label: 'Claude Code',
    how: 'Your own Claude sign-in, inside Claude Code',
    about:
      'It uses your own Claude sign-in, and what its agents do counts on your plan’s limits. For steady work of many agents, use an API key.',
    signIn: 'Sign in by running claude in a terminal.',
    plan: 'Ready · uses your Claude plan',
  },
  antigravity: {
    label: 'Antigravity',
    how: 'Your own Google sign-in, inside Antigravity',
    about:
      'It uses your own Google sign-in and plan. On a personal account Google may use what you send, and people may read it: turn that off in Antigravity’s settings, and keep client data out.',
    signIn: 'Sign in by running agy in a terminal.',
    plan: 'Ready · uses your Google plan',
  },
}

const LABELS = Object.values(SWITCH_WORDS).map(({ label }) => label)
/** Said where an agent's engine is chosen: neither way to or from these programs exists (RT.CC-2). */
export const NEEDS_NEW_AGENT = `For ${LABELS.join(' or ')}, add a new agent.`

export const isSwitchedRuntime = (runtime: string | undefined): runtime is SwitchedCodingRuntime =>
  Object.hasOwn(SWITCH_WORDS, runtime ?? '')
