import type { CodingRuntime } from '@score/contract'
import type { CodingDriver } from './types.ts'

const never = (): never => {
  throw new Error('This program has no driver in this version of Score.')
}

/**
 * A coding program that Score doesn't start: one that is no longer part of it (RT.CC-10), or one that was planned and
 * dropped (decision 111) while the database accepted it. This only names it, so an agent or run stored with it can be listed
 * and explained: there is no program to start, and `supported: false` keeps the locator from offering it anywhere.
 */
export const goneProgram = (runtime: CodingRuntime, label: string): CodingDriver => ({
  runtime,
  label,
  executable: '',
  testedVersions: [],
  supported: false,
  quota: 'Not available.',
  verifiedPermissions: [],
  requiresReadAck: () => true,
  parseVersion: () => null,
  buildArgs: never,
  createParser: never,
})
