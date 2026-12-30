import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { startProgram, type BoxDeps, type BoxPlan } from '../../src/connector-programs/box-start.ts'
import { preparePlace, programPlace } from '../../src/connector-programs/place.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import { realProcesses } from '../../src/runtimes/score/sandbox/local-ending.ts'
import { createLocalSandbox } from '../../src/runtimes/score/sandbox/local-run.ts'
import { startHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import { attackWith, reachedIn, starter } from '../agent-box/keyring-attack.ts'
import { shortFolder } from '../desks/made-up.ts'
import { realClock } from '../score/engine-helpers.ts'
import { localShell, passed } from '../score/local-made-up.ts'

// LD-23: the kernel's keyring from inside the real boxes of a connector's program, of an app and of a Score agent's command. Each is
// begun in a session keyring of its own with one made-up key in it.

const python = pdeathsigSupport().python!
let top: string
let starts: string
beforeEach(() => {
  top = realpathSync(shortFolder())
  starts = join(top, 'starts')
})
afterEach(() => rmSync(top, { recursive: true, force: true }))
/** The attack in a folder that the box shows, beside the number of the key. */
function attackIn(folder: string): string {
  const [key, attack] = [join(folder, 'key'), join(folder, 'attack.py')]
  writeFileSync(starts, starter(python, key), { mode: 0o700 })
  writeFileSync(attack, attackWith(key))
  return attack
}

/** A connector's program with these arguments for Python; an app starts the same way. */
function program(own: (folder: string) => string[], start: BoxDeps['start'] = startHeld) {
  const place = programPlace(join(top, 'desks'), 'one')
  preparePlace(join(top, 'desks'), place)
  const plan: BoxPlan = {
    ...{ id: 'one', place, own: place.own, starts: { with: 'python', file: null } },
    ...{ args: own(place.own), code: null, internet: false, folders: [], values: {} },
  }
  return startProgram(plan, {
    ...{ start, bwrap: () => findBwrap(), python: () => starts, forbidden: [] },
    ...{ node: localPrograms().node, runs: { made: () => undefined }, processes: realProcesses },
    units: { ready: () => true, wrap: (_id, command) => command, nameOf: () => 'made-up' },
  })
}
function command(
  words: (folder: string) => string,
  ready: boolean,
  start: BoxDeps['start'] = startHeld,
) {
  const work = join(top, 'work')
  mkdirSync(work)
  const sandbox = createLocalSandbox({
    ...{ start, bwrap: () => findBwrap(), python: () => starts, forbidden: [] },
    ...{ confinement: () => ({ networkOff: passed, networkOn: passed }), clock: realClock },
    ...{ programs: localPrograms(), checkRoot: (path) => Promise.resolve(path) },
    ...{ runIsOpen: () => true, leftoversListed: () => true, processes: realProcesses },
    store: { made: () => undefined, gone: () => undefined },
    units: { ready: () => ready, wrap: (_id, inner) => inner },
  })
  return sandbox.run(localShell(work, words(work)))
}

describe.runIf(findBwrap().ok)('no key of the person’s session is reached', () => {
  test('by a program of a connector, nor by an app, which starts the same way', async () => {
    const box = program((own) => ['-I', attackIn(own)])
    let said = ''
    box.onOutput((_stream, piece) => (said += piece.toString()))
    box.say(null)
    expect(await box.ended, said).toBe(0)
    expect(reachedIn(said)).toEqual([])
  })

  test.each([true, false])('by a command of a Score agent; in a unit: %s', async (ready) => {
    const end = await command((work) => `/usr/bin/python3 -I '${attackIn(work)}'`, ready)
    if (end.kind !== 'exited') throw new Error(`It ended as ${end.kind}`)
    expect([end.code, end.err.toString()]).toEqual([0, ''])
    expect(reachedIn(end.out.toString())).toEqual([])
  })

  test('on a processor that Score has no filter for, neither box starts', async () => {
    const real = Object.getOwnPropertyDescriptor(process, 'arch')!
    const start = vi.fn<BoxDeps['start']>(() => {
      throw new Error('It was started')
    })
    Object.defineProperty(process, 'arch', { ...real, value: 'riscv64' })
    try {
      expect(() => program(() => [], start)).toThrow('on this kind of processor')
      expect((await command(() => 'true', false, start)).kind).toBe('unavailable')
    } finally {
      Object.defineProperty(process, 'arch', real)
    }
    expect(start).not.toHaveBeenCalled()
  })
})
