import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountPoints } from './runtimes/confine/antigravity.ts'

/** A home for nobody, in which Antigravity was started once: fake mode shows its made-up program this and never the person's. */
export function makeFakePerson(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'score-fake-person-')))
  for (const folder of mountPoints(home)) mkdirSync(folder, { recursive: true, mode: 0o700 })
  return home
}
