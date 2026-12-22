import type { CodingDriver } from './types.ts'

const never = (): never => {
  throw new Error('OpenCode has no driver in this version of Score.')
}

/**
 * OpenCode was planned and dropped (decision 111), but the database has always accepted it (migrations 0047 and 0052). This
 * entry only names it, so an agent stored with it can be listed, explained and removed: there is no program to start, and
 * `supported: false` keeps the locator from offering it anywhere.
 */
export const opencodeDriver: CodingDriver = {
  runtime: 'opencode',
  label: 'OpenCode',
  executable: '',
  testedVersions: [],
  supported: false,
  quota: 'Not available.',
  promptVia: 'stdin',
  verifiedPermissions: [],
  warning: null,
  requiresReadAck: () => true,
  parseVersion: () => null,
  buildArgs: never,
  createParser: never,
}
