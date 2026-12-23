import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { DESK_PROGRAMS } from '../../src/desks/box/start.ts'
import { probeDesk, type DeskProbeDeps } from '../../src/desks/desk-probe.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import type { probeConfinement } from '../../src/runtimes/confine/probe.ts'
import { shortFolder } from './made-up.ts'

const { node } = localPrograms()
const passed: typeof probeConfinement = () => Promise.resolve({ passed: true, checks: [] })
const deps = (change: Partial<DeskProbeDeps> = {}): DeskProbeDeps => ({
  home: '/made/up',
  forbidden: [],
  programs: { node, ...DESK_PROGRAMS },
  bwrap: () => ({ ok: true, path: '/usr/bin/bwrap' }),
  python: () => 'python3',
  limited: () => true,
  isProgram: () => true,
  probe: passed,
  ...change,
})

test.each([
  [
    'Google Chrome isn’t installed.',
    { isProgram: (path: string) => path !== DESK_PROGRAMS.browser },
  ],
  [
    'TigerVNC’s Xvnc isn’t installed.',
    { isProgram: (path: string) => path !== DESK_PROGRAMS.screen },
  ],
  [
    'bwrap isn’t installed.',
    { bwrap: () => ({ ok: false as const, reason: 'bwrap isn’t installed.' }) },
  ],
  ['Score can’t start programs in a way that it can surely end.', { python: () => null }],
  ['This computer can’t limit how much memory a screen takes.', { limited: () => false }],
  ['A wall is missing.', { probe: () => Promise.resolve({ passed: false as const, reason: 'A wall is missing.', checks: [] }) }], // prettier-ignore
])('not ready: %s', async (reason, change) => {
  expect(await probeDesk(deps(change))).toEqual({ ready: false, reason })
})

test('ready only after the box was tested for both kinds of desk, each time without the network', async () => {
  const probe = vi.fn(passed)
  expect(await probeDesk(deps({ probe }))).toEqual({ ready: true, reason: null })
  expect(probe.mock.calls.map(([asked]) => asked.network)).toEqual([false, false])
})

describe.skipIf(!findBwrap().ok)('with the real bwrap and made-up programs', () => {
  // Never the real browser or screen: the folder of the made-up one is shown in its place, and nothing in it is started.
  function computer() {
    const top = realpathSync(shortFolder())
    for (const name of ['score', 'login', 'chrome']) mkdirSync(join(top, name))
    writeFileSync(join(top, 'score', 'sealing.key'), 'made up')
    writeFileSync(join(top, 'chrome', 'chrome'), 'made up', { mode: 0o755 })
    return {
      ...{ home: join(top, 'score'), forbidden: [join(top, 'score'), join(top, 'login')] },
      programs: { node, screen: '/usr/bin/env', browser: join(top, 'chrome', 'chrome') },
      ...{ bwrap: findBwrap, probe: undefined, isProgram: undefined },
    }
  }

  test('all that a desk sees is shown, and every wall holds', async () => {
    const began = performance.now()
    expect(await probeDesk(deps(computer()))).toEqual({ ready: true, reason: null })
    console.info(`probe of a desk: ${Math.round(performance.now() - began)} ms`)
  })

  test('a browser that lies in a folder no program may see is refused', async () => {
    const { programs, forbidden, ...rest } = computer()
    const walls = [...forbidden, join(programs.browser, '..')]
    const answer = await probeDesk(deps({ ...rest, programs, forbidden: walls }))
    expect(answer).toMatchObject({ ready: false, reason: expect.stringMatching(/must not see/) as string }) // prettier-ignore
  })
})
