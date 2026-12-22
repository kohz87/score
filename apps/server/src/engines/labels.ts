import { turnedOff } from '../runtimes/coding/cli.ts'
import { DRIVERS } from '../runtimes/coding/drivers.ts'
import { isCodingRuntime, isHermesRuntime } from './engine-of.ts'

/** The name of whoever runs something, for text: never "Hermes" for a coding agent. */
export function engineLabel(runtime: string): string {
  if (isHermesRuntime(runtime)) return 'Hermes'
  return isCodingRuntime(runtime) ? DRIVERS[runtime].label : runtime === 'score' ? 'Score' : runtime
}

/** What a turned-off engine says, wherever it is asked. */
export const engineOffSentence = (runtime: string): string =>
  isCodingRuntime(runtime)
    ? turnedOff(DRIVERS[runtime])
    : `${engineLabel(runtime)} is turned off in this version of Score.`
