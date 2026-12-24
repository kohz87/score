import type { PersonalCodingRuntime } from '@score/contract'

/** The words of a coding program that works only for the person, on their own plan (RT.CC-1, RT.CC-6). */
export const PERSONAL_WORDS: Readonly<
  Record<
    PersonalCodingRuntime,
    { label: string; how: string; about: string; get: string; signIn: string; plan: string }
  >
> = {
  'claude-code': {
    label: 'Claude Code',
    how: 'Your own Claude sign-in, inside Claude Code',
    about:
      'What it does counts on your plan’s limits. For steady work of many agents, use an API key.',
    get: 'You get it at claude.com/claude-code.',
    signIn: 'Sign in by running claude in a terminal.',
    plan: 'Ready · uses your Claude plan',
  },
  antigravity: {
    label: 'Antigravity',
    how: 'Your own Google sign-in, inside Antigravity',
    about:
      'On a personal account Google may use what you send, and people may read it. Turn that off in Antigravity’s settings, and keep client data out.',
    get: 'You get it at antigravity.google.',
    signIn: 'Sign in by running agy in a terminal.',
    plan: 'Ready · uses your Google plan',
  },
}

const LABELS = Object.values(PERSONAL_WORDS).map(({ label }) => label)
/** Said where an agent's engine is chosen: neither way to or from these programs exists (RT.CC-2). */
export const NEEDS_NEW_AGENT = `For ${LABELS.join(' or ')}, add a new agent.`
