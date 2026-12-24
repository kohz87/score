// RT.CC-5: Claude Code and Antigravity are on until somebody turns them off, so every run that starts a Score for a test
// must keep it from the real programs of this computer. What the guard does is tested in
// apps/server/test/runtimes/no-real-programs.test.ts; here, that every such run has it.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const read = (path) => readFileSync(path, 'utf8')
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|mjs|sh)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))

test('the server’s tests and both Playwright runs put the stand-ins on the PATH before anything starts', () => {
  expect(read('apps/server/vitest.config.ts')).toContain(
    "globalSetup: ['./test/helpers/no-real-programs-setup.ts']",
  )
  for (const config of ['playwright.config.ts', 'e2e/readme/playwright.config.ts']) {
    const text = read(config)
    const guard = text.search(/^trapRealPrograms\(join\(runDir, 'no-real-programs'\)\)$/m)
    expect(guard, config).toBeGreaterThan(-1)
    expect(guard, config).toBeLessThan(text.indexOf('export default defineConfig'))
  }
  expect(read('e2e/global-teardown.ts')).toContain("trappedStarts(join(dir, 'no-real-programs'))")
  // Any other Playwright config would need it too.
  const configs = files('e2e').filter((path) => path.endsWith('playwright.config.ts'))
  expect(configs).toEqual(['e2e/readme/playwright.config.ts'])
})

/** A server that is started for a browser test, a measurement or a picture. */
const STARTS =
  /scripts\/start\.mjs|'\.\.\/scripts\/score'|apps\/server\/src\/index\.ts|\bstartServer\(|load-server\.ts|\bpnpm dev\b/

test('no browser test, measurement or picture starts a server in live mode, or gives it a PATH of its own', () => {
  const paths = ['playwright.config.ts', ...files('e2e'), ...files('scripts')].filter(
    (path) => !path.endsWith('.test.mjs'),
  )
  for (const path of paths) expect(read(path), path).not.toMatch(/SCORE_MODE\W+live/)
  const starting = paths.filter((path) => STARTS.test(read(path)))
  expect(starting.sort()).toEqual([
    'e2e/bold-first-run.spec.ts',
    'e2e/chat-streaming.spec.ts',
    'e2e/phone.spec.ts',
    'e2e/production.spec.ts',
    'e2e/readme/playwright.config.ts',
    'e2e/remote-access.spec.ts',
    'e2e/score-agent-server.mjs',
    'e2e/terminal.spec.ts',
    'playwright.config.ts',
    'scripts/load-server.ts', // `load-test.ts` starts it in fake mode, without a fake program
    'scripts/load-test.ts',
    'scripts/start.mjs', // `pnpm start`: in the mode it is given
  ])
  for (const path of starting) {
    const text = read(path)
    if (path !== 'scripts/load-server.ts' && path !== 'scripts/start.mjs')
      expect(text, path).toMatch(/SCORE_MODE\W+fake/)
    for (const [, value] of text.matchAll(/\bPATH: ([^,\n}]+)/g))
      expect(value, path).toMatch(/^process\.env\.PATH!?$/)
  }
})

test('every web server of the browser tests is in fake mode', () => {
  const text = read('playwright.config.ts')
  expect(text.match(/SCORE_HOME: /g)).toHaveLength(text.match(/SCORE_MODE: 'fake'/g).length)
})
