import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'

// codex-task.sh exits 75 (switch to the fallback coder) only when codex_quota_hit finds the quota message in the run's log.
const dir = mkdtempSync(join(tmpdir(), 'codex-quota-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function hit(log) {
  const file = join(dir, 'round.log')
  writeFileSync(file, log)
  const script =
    'set -euo pipefail; source scripts/codex-quota.sh; if codex_quota_hit "$1"; then echo hit; else echo miss; fi'
  return execFileSync('bash', ['-c', script, '_', file], { encoding: 'utf8' }).trim()
}

const big = 'exec\n'.repeat(200_000)
const credit = 'ERROR: unexpected status 402 Payment Required: {"error":"Insufficient balance"}\n'

test('a 402 at the end of a long log is a quota stop (sed was killed by SIGPIPE under pipefail)', () => {
  expect(hit(big + credit)).toBe('hit')
})

test('the message is found wherever it is, coloured or not, and a clean log is not a quota stop', () => {
  expect(hit(credit + big)).toBe('hit')
  expect(hit(big + '\x1b[31mYou have hit your limit\x1b[0m\n' + big)).toBe('hit')
  expect(hit(big)).toBe('miss')
  expect(hit('')).toBe('miss')
})
