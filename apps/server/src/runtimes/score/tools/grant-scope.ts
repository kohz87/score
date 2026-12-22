import type { TOO_COMPLEX } from '../../../domain/engine/command-check/score-patterns.ts'

// Which warnings say too little about a command to stand for others (RT-runtime.md 7.2).

/** These ask a person with approvals off too (RT.R3-0, question 3). With "no" the list is empty. */
export const ALWAYS_ASK: readonly string[] = [
  'git force push (rewrites remote history)',
  'git force push short flag (rewrites remote history)',
  'delete a repository',
]
/** Its type is the name itself, so a renamed category fails the type check. */
export const UNREADABLE: typeof TOO_COMPLEX = 'too complex to check'

/** Whether a grant with these warnings covers this one command only: two unreadable commands have nothing in common. */
export const coversOneCommand = (keys: readonly string[]): boolean =>
  keys.some((key) => key === UNREADABLE || ALWAYS_ASK.includes(key))
