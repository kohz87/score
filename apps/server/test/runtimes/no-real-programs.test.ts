import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { locatorForMode } from '../../src/runtimes/coding/cli.ts'
import { DRIVERS } from '../../src/runtimes/coding/drivers.ts'
import { resolveOnPath } from '../../src/runtimes/coding/native-exec.ts'
import {
  assertNothingTrapped,
  REAL_PROGRAMS,
  trapRealPrograms,
  trappedStarts,
} from '../helpers/no-real-programs.ts'
import { coding, dir, rebootWith, setEnv, setupCodingRuntime } from './coding-runtime-helpers.ts'
import { addClaude } from './coding-switch-helpers.ts'

// RT.CC-5: Claude Code and Antigravity are on until somebody turns them off, so nothing but these rules keeps a test, an
// e2e server or fake mode from the real programs of this computer.

setupCodingRuntime()
const on = () => true
const drivers = Object.values(DRIVERS).filter((driver) => driver.supported)

test('in every test the stand-ins come first on the PATH, and they name every program Score can start', () => {
  expect(drivers.map((driver) => driver.executable).sort()).toEqual([...REAL_PROGRAMS].sort())
  for (const name of REAL_PROGRAMS)
    expect(basename(dirname(resolveOnPath(name, process.env['PATH'])!))).toMatch(
      /^score-no-real-programs-/,
    )
})

test('a stand-in that is started is told of, and makes the run red', () => {
  const folder = join(mkdtempSync(join(tmpdir(), "it's-")), 'bin')
  const env = { PATH: process.env['PATH'] }
  trapRealPrograms(folder, env)
  trapRealPrograms(folder, env)
  expect(env.PATH).toBe(`${folder}:${process.env['PATH']}`)
  expect(() => assertNothingTrapped(folder)).not.toThrow()
  expect(spawnSync('claude', ['--version'], { env }).status).toBe(97)
  expect(trappedStarts(folder)).toEqual(['claude --version'])
  expect(() => assertNothingTrapped(folder)).toThrow('claude --version')
})

test.each([
  ['fake', {}],
  ['live', { NODE_ENV: 'test' }],
] as const)('a %s server of a test without a fake program starts none', async (mode, env) => {
  const locator = locatorForMode(mode, { ...process.env, ...env }, on)
  expect((await locator.info()).map(({ state }) => state)).toEqual(
    drivers.map(() => 'not_installed'),
  )
  for (const driver of drivers) {
    expect(() => locator.command(driver)).toThrow(/never starts/)
    expect(locator.interactive(driver)).toBeNull()
    expect(await locator.signedIn(driver)).toBe('unknown')
  }
})

test('a live session in fake mode is the fake program, never the one on the PATH', async () => {
  const bin = join(dir, 'decoys')
  const env = { PATH: process.env['PATH'] }
  trapRealPrograms(bin, env)
  setEnv('PATH', env.PATH)
  addClaude('one')
  const command = await coding.interactiveCommand('one')
  expect(command).toMatchObject({
    file: process.execPath,
    args: [expect.any(String), 'claude-code'],
  })
  await rebootWith({ locator: locatorForMode('fake', { ...process.env }, on) })
  expect(await coding.interactiveCommand('one')).toBeNull()
  expect(trappedStarts(bin)).toEqual([])
})
