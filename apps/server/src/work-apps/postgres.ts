import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// PostgreSQL's own programs, for a database in the box of an app (decision 252). Score starts nothing of it outside a box, and never
// talks to one that runs on this computer.

export interface Postgres {
  bin: string
  /** Not in /usr, so it has to be shown: only tests have one elsewhere. */
  shown: string | null
  libs: string | null
}
/** What a person runs when it isn't there. */
export const POSTGRES_INSTALL = 'sudo apt install postgresql'

const isProgram = (path: string) => {
  try {
    return (statSync(path).mode & 0o111) !== 0
  } catch {
    return false
  }
}
/** The newest one of the system's packages, or null. `usr` is another folder only in tests. */
export function findPostgres(usr = '/usr'): Postgres | null {
  const all = join(usr, 'lib', 'postgresql')
  let versions: string[]
  try {
    versions = readdirSync(all).filter((name) => /^\d{2,3}$/.test(name))
  } catch {
    return null
  }
  const elsewhere = usr !== '/usr'
  return (
    versions
      .toSorted((a, b) => Number(b) - Number(a))
      .map((version) => join(all, version, 'bin'))
      .filter((bin) => ['initdb', 'postgres'].every((name) => isProgram(join(bin, name))))
      .map((bin) => ({
        bin,
        shown: elsewhere ? usr : null,
        libs: elsewhere ? join(usr, 'lib', 'x86_64-linux-gnu') : null,
      }))[0] ?? null
  )
}
