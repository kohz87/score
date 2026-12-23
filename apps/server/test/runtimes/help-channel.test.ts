import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { DRIVERS } from '../../src/runtimes/coding/drivers.ts'

// The real `agy --help` (1.6.1, 1.6.3) writes to stderr. Score read stdout alone, so it refused every version it wasn't
// tested with. Found by the lead with the real program, 2026-12-24; here with a made-up one.

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'score-help-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function help(body: string): Promise<string | null> {
  const script = join(dir, 'cli.mjs')
  writeFileSync(script, body)
  return new CliLocator({ fakeCli: script }).help(DRIVERS.antigravity, ['--help'])
}

test('the help is read from the channel it comes on', async () => {
  expect(await help("process.stderr.write('  -p  on stderr\\n')")).toBe('  -p  on stderr\n')
  expect(await help("process.stdout.write('  -p  on stdout\\n')")).toBe('  -p  on stdout\n')
  const both = "process.stderr.write('a warning'); process.stdout.write('  -p  the help\\n')"
  expect(await help(both)).toBe('  -p  the help\n')
  expect(await help("process.stderr.write('  -p  x'); process.exitCode = 1")).toBeNull()
})
