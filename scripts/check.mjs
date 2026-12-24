// `pnpm check`: every gate step, timed, each with its own log. On a machine with 8 or more cores the static steps run
// side by side and then the test suites; with fewer cores (CI runners) or CHECK_SERIAL=1 they run one after another, as
// `pnpm check:serial` always does. Lint and format keep a content-keyed cache and tsc builds incrementally under
// node_modules/.cache/score-check, so a warm run re-reads only what changed. ESLint here uses no type information, so
// a file's lint result depends only on its own content and the config, which is what the cache keys on.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const cache = join('node_modules', '.cache', 'score-check')
const logs = join(cache, 'logs')
mkdirSync(logs, { recursive: true })

const tsc = (name, project) => ({
  name: `typecheck:${name}`,
  cmd: `pnpm exec tsc -p ${project} --incremental --tsBuildInfoFile ${join(cache, `tsc-${name}.tsbuildinfo`)}`,
})

/** The steps the old chain ran before the test suites: when one fails, the tests are not run. */
export const blocksTests = (name) =>
  name === 'lint' || name === 'format' || name === 'structure' || name.startsWith('typecheck:')

/** The static steps: independent of each other and of the tests. */
export const staticSteps = [
  {
    name: 'lint',
    cmd: `pnpm exec eslint . --cache --cache-strategy content --cache-location ${join(cache, 'eslint')}`,
  },
  {
    name: 'format',
    cmd: `pnpm exec prettier --check . --cache --cache-strategy content --cache-location ${join(cache, 'prettier')}`,
  },
  tsc('contract', 'packages/contract/tsconfig.json'),
  tsc('server', 'apps/server/tsconfig.json'),
  tsc('web', 'apps/web/tsconfig.json'),
  tsc('scripts', 'scripts/tsconfig.json'),
  tsc('e2e', 'e2e/tsconfig.json'),
  { name: 'structure', cmd: 'node scripts/structure-check.mjs' },
  { name: 'test:structure', cmd: 'pnpm exec vitest run --testTimeout=30000 scripts/*.test.mjs' },
  { name: 'test:plugin', cmd: 'cd hermes-plugin && uv run --offline pytest -q' },
  { name: 'license', cmd: 'node scripts/license-check.mjs' },
]

/**
 * The test suites: each package's `test` script with its worker cap (SCORE_TEST_WORKERS, default 4). When they run side by
 * side on 12 or more cores, the server suite (the long one, mostly waiting on child processes and timers) gets 6 workers
 * and web 3. Measured on 14 cores (EG.10, 2026-12-07): 4 + 4 took 322 s; 6 + 3 took 247 s at 66% CPU on average, 78% at
 * most; 8 + 4 took 215 s but averaged 81% (over Score's 80% ceiling) and a timing test failed. A SCORE_TEST_WORKERS set by
 * the caller always wins.
 */
export function testSteps(parallel, cores = availableParallelism(), env = process.env) {
  const workers = (count) =>
    parallel && cores >= 12 && env['SCORE_TEST_WORKERS'] === undefined
      ? `SCORE_TEST_WORKERS=${count} `
      : ''
  return [
    { name: 'test:contract', cmd: 'pnpm --filter @score/contract test' },
    { name: 'test:web', cmd: `${workers(3)}pnpm --filter @score/web test` },
    { name: 'test:server', cmd: `${workers(6)}pnpm --filter @score/server test` },
  ]
}

function run(step) {
  const started = Date.now()
  const log = join(logs, `${step.name.replace(':', '-')}.txt`)
  return new Promise((resolve) => {
    const child = spawn('bash', ['-c', step.cmd], { stdio: ['ignore', 'pipe', 'pipe'] })
    const out = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => out.push(chunk))
    child.on('close', (code) => {
      writeFileSync(log, Buffer.concat(out))
      const seconds = (Date.now() - started) / 1000
      console.log(
        `${code === 0 ? 'ok  ' : 'FAIL'} ${step.name.padEnd(18)} ${seconds.toFixed(1).padStart(6)} s`,
      )
      resolve({ ...step, code, seconds, log })
    })
  })
}

async function runAll(steps, parallel) {
  if (parallel) return Promise.all(steps.map(run))
  const results = []
  for (const step of steps) results.push(await run(step))
  return results
}

async function main() {
  const parallel = process.env['CHECK_SERIAL'] !== '1' && availableParallelism() >= 8
  const started = Date.now()
  console.log(
    `check: ${parallel ? 'parallel' : 'serial'} on ${availableParallelism()} cores; logs in ${logs}`,
  )
  const results = await runAll(staticSteps, parallel)
  // The tests run unless a step the old chain ran before them failed (lint, format, typecheck, structure); a failed
  // plugin, structure-test or license step, which came after the tests there, never hides a test failure (EG review).
  if (results.every((result) => result.code === 0 || !blocksTests(result.name)))
    results.push(...(await runAll(testSteps(parallel), parallel)))
  const failed = results.filter((result) => result.code !== 0)
  for (const result of failed) {
    const text = readFileSync(result.log, 'utf8').split('\n')
    console.log(`\n--- ${result.name} (exit ${result.code}), last lines of ${result.log} ---`)
    console.log(text.slice(-40).join('\n'))
  }
  const total = ((Date.now() - started) / 1000).toFixed(1)
  console.log(
    `\ncheck: ${failed.length === 0 ? 'passed' : `${failed.length} step(s) failed`} in ${total} s`,
  )
  process.exitCode = failed.length === 0 ? 0 : 1
}

/** Whether `entry` (process.argv[1]) is the file at `url`: real paths, encoded the same way, so a checkout under a path
 * with spaces or reached through a symlink still runs (a bare string comparison silently skipped main, EG review). */
export function isEntry(url, entry) {
  try {
    return entry !== undefined && pathToFileURL(realpathSync(entry)).href === url
  } catch {
    return false
  }
}

if (isEntry(import.meta.url, process.argv[1])) await main()
else if (process.argv[1]?.endsWith('check.mjs')) {
  // Run as a script but not recognised as this file: fail loudly rather than pass without checking anything.
  console.error(`check: cannot tell whether ${process.argv[1]} is this script; refusing to pass`)
  process.exitCode = 1
}
