import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { DESKTOP_PROGRAMS } from '../../src/desks/box/desktop.ts'
import { startBox } from '../../src/desks/box/start.ts'
import { deskPlace, prepareDesk } from '../../src/desks/desk-folder.ts'
import type { ScreenKind } from '../../src/desks/types.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import { realProcesses } from '../../src/runtimes/score/sandbox/local-ending.ts'
import { startHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import { attackWith, reachedIn, starter } from '../agent-box/keyring-attack.ts'
import { shortFolder } from './made-up.ts'

// AB-8 for the screens: the kernel's keyring from inside a desk's real box, by a made-up program in the place of its Xvnc. The
// box is begun in a session keyring of its own with one made-up key in it.

const python = pdeathsigSupport().python!

async function attacked(kind: ScreenKind): Promise<string> {
  const base = shortFolder()
  try {
    const place = deskPlace(base, 'builder', [], kind)
    prepareDesk(base, place)
    const tools = join(base, 'tools')
    mkdirSync(tools)
    const [key, said] = [join(place.box, 'key'), join(place.box, 'said')]
    const starts = join(tools, 'starts')
    writeFileSync(starts, starter(python, key), { mode: 0o700 })
    const screen = join(tools, 'screen')
    const text = `#!${python} -I\nimport sys\nsys.stdout = open('${said}', 'w')\n${attackWith(key)}`
    writeFileSync(screen, text, { mode: 0o700 })
    const programs = { node: localPrograms().node, screen, browser: join(tools, 'browser') }
    const box = startBox(
      'builder',
      place,
      {
        ...{ start: startHeld, bwrap: () => findBwrap(), python: () => starts, forbidden: [] },
        ...{
          programs,
          desktop: { ...DESKTOP_PROGRAMS, ...programs, driver: join(tools, 'driver') },
        },
        ...{ store: { made: () => undefined }, processes: realProcesses, log: () => undefined },
        units: { ready: () => true, wrap: (_id, command) => command, nameOf: () => 'made-up' },
      },
      kind,
    )
    expect(await box.ended).toBe('The screen ended by itself.')
    expect(dirname(said)).toBe(place.box)
    return existsSync(said) ? readFileSync(said, 'utf8') : ''
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

test.each(['browser', 'desktop'] as const)(
  'LD-20: no program in the box of a %s reaches a key of the person’s session',
  async (kind) => {
    expect(reachedIn(await attacked(kind))).toEqual([])
  },
)
