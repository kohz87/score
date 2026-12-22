import { engineOffSentence } from '../../engines/labels.ts'

// RT.E1: a step whose coding engine is turned off ends on its first refusal. Its disposition carries the sentence the
// person and the lead read, and these are the only places that write or read it.

const PREFIX = 'engine_off: '

export const engineOffDisposition = (runtime: string): string =>
  `${PREFIX}${engineOffSentence(runtime)}`

/** The sentence of a step ended or held because its engine is turned off; null for any other disposition. */
export const engineOffReason = (disposition: string | null | undefined): string | null =>
  disposition?.startsWith(PREFIX) ? disposition.slice(PREFIX.length) : null
