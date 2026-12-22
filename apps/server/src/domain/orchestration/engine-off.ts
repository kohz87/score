import { turnedOff } from '../../runtimes/coding/cli.ts'
import { DRIVERS } from '../../runtimes/coding/drivers.ts'
import type { CodingRuntime } from '@score/contract'

// RT.E1: a step whose coding engine is turned off ends on its first refusal. Its disposition carries the sentence the
// person and the lead read, and these are the only places that write or read it.

const PREFIX = 'engine_off: '

/** The name of whoever runs a step, for text: never "Hermes" for a coding agent. */
export const engineLabel = (runtime: string): string =>
  runtime === 'hermes' ? 'Hermes' : (DRIVERS[runtime as CodingRuntime]?.label ?? runtime)

export const engineOffSentence = (runtime: string): string =>
  turnedOff(DRIVERS[runtime as CodingRuntime])

export const engineOffDisposition = (runtime: string): string =>
  `${PREFIX}${engineOffSentence(runtime)}`

/** The sentence of a step ended or held because its engine is turned off; null for any other disposition. */
export const engineOffReason = (disposition: string | null | undefined): string | null =>
  disposition?.startsWith(PREFIX) ? disposition.slice(PREFIX.length) : null
