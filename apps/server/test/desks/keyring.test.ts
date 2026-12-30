import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
import { ATTACK, LIB, NAME, NAMES, SECRET } from '../agent-box/keyring-attack.ts'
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
    const program = (name: string, text: string) => {
      const path = join(tools, name)
      writeFileSync(path, `#!${python} -I\n${text}`)
      chmodSync(path, 0o700)
      return path
    }
    const [key, said] = [join(place.box, 'key'), join(place.box, 'said')]
    // In the place of Python for the start: takes the made-up key along and becomes it.
    const starts = program(
      'starts',
      `${LIB}
call(keyctl, 1, 0)
key, _ = call(add, b'user', b'${NAME}', b'${SECRET}', ${SECRET.length}, -3)
open('${key}', 'w').write(str(key))
os.execv('${python}', ['${python}', *sys.argv[1:]])
`,
    )
    const screen = program(
      'screen',
      `import sys
sys.stdout = open('${said}', 'w')
${ATTACK.replace('@KEY@', `int(open('${key}').read())`)}
for path in ('/proc/keys', '/proc/key-users'):
    try:
        print('file', len(open(path).read()))
    except OSError:
        print('file', 0)
`,
    )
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
    const said = await attacked(kind)
    for (const name of NAMES) expect(said).toContain(`${name} EPERM`)
    expect(said).not.toMatch(new RegExp(`reached|${SECRET}|${NAME}`))
    expect(said.match(/^file .*$/gm)).toEqual(['file 0', 'file 0'])
  },
)
