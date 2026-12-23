import type { SwitchedCodingRuntime } from '@score/contract'

/** The words of a coding program that is off until a person turns it on (RT.CC-1). A second one is one more entry. */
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
}

export const isSwitchedRuntime = (runtime: string | undefined): runtime is SwitchedCodingRuntime =>
  Object.hasOwn(SWITCH_WORDS, runtime ?? '')
