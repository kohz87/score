import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

// Claude Code and Antigravity are on until somebody turns them off (RT.CC-5), so "off" no longer keeps a test server from
// the real programs of this computer. Whatever a test starts gets a PATH where stand-ins come first: they do nothing but
// write down that they were started, and a run that started one is red.

export const REAL_PROGRAMS = ['claude', 'agy', 'codex'] as const
const RECORD = 'started.txt'
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** Puts the stand-ins in `folder` and that first on `env.PATH`. Doing it again changes nothing. */
export function trapRealPrograms(folder: string, env: NodeJS.ProcessEnv = process.env): void {
  mkdirSync(folder, { recursive: true })
  for (const name of REAL_PROGRAMS) {
    const file = join(folder, name)
    if (existsSync(file)) continue
    const line = `printf '%s\\n' "${name} $*" >> ${quoted(join(folder, RECORD))}`
    writeFileSync(file, `#!/bin/sh\n${line}\nexit 97\n`)
    chmodSync(file, 0o755)
  }
  const path = env['PATH'] ?? ''
  if (path.split(delimiter)[0] !== folder) env['PATH'] = `${folder}${delimiter}${path}`
}

/** One line for each time a stand-in was started. */
export const trappedStarts = (folder: string): string[] => {
  const record = join(folder, RECORD)
  return existsSync(record) ? readFileSync(record, 'utf8').split('\n').filter(Boolean) : []
}

/** Throws when something looked for a real program on the PATH and started it. */
export function assertNothingTrapped(folder: string): void {
  const started = trappedStarts(folder)
  if (started.length > 0)
    throw new Error(
      `A test would have started a real coding program of this computer: ${[...new Set(started)].join('; ')}. Give its server SCORE_CODING_FAKE_CLI, or a locator with a fake one.`,
    )
}
