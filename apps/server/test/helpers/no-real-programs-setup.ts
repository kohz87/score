import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertNothingTrapped, trapRealPrograms } from './no-real-programs.ts'

/** Once for the whole run, before the workers start: they and everything they start inherit this PATH. */
export default function setup(): () => void {
  const folder = mkdtempSync(join(tmpdir(), 'score-no-real-programs-'))
  trapRealPrograms(folder)
  return () => {
    try {
      assertNothingTrapped(folder)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }
}
