/**
 * The versions of Claude Code that Score may start for long work. The one place for it: a new version comes in here after
 * `node scripts/long-work-check.mjs --real` has passed with it (docs/runbooks/LW-1-real-check.md).
 */
export const LONG_WORK_VERSIONS: readonly string[] = ['2.1.358']

/**
 * Those with which the whole real check has passed, the part by hand too ("Real check before switching on" there). Only with one
 * of these can a person switch long work on (decision 245). None has yet.
 */
export const LONG_WORK_CHECKED: readonly string[] = []
