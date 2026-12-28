/**
 * The versions of Claude Code that Score may start for long work, and with which a person can switch it on. The one place for it: a new version comes in here after
 * `node scripts/long-work-check.mjs --real` has passed with it (docs/runbooks/LW-1-real-check.md).
 */
export const LONG_WORK_VERSIONS: readonly string[] = ['2.1.358']
