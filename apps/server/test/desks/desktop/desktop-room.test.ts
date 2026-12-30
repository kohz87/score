import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { DESKTOP_PROGRAMS, ROOM_BYTES } from '../../../src/desks/box/desktop.ts'
import { startBox } from '../../../src/desks/box/start.ts'
import { deskPlace, prepareDesk, takeSockets } from '../../../src/desks/desk-folder.ts'
import { pdeathsigSupport } from '../../../src/runtimes/coding/pdeathsig-exec.ts'
import { findBwrap } from '../../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../../src/runtimes/confine/open-bound.ts'
import { realProcesses } from '../../../src/runtimes/score/sandbox/local-ending.ts'
import { startHeld } from '../../../src/runtimes/score/sandbox/start-process.ts'
import { shortFolder } from '../made-up.ts'

// NEW DT-14, LD-25: what a program of a desktop writes, from inside its real box, by a made-up one in the place of its Xvnc.

const python = pdeathsigSupport().python!
/** Tries every folder that it sees, and says where it could write and how much is there. */
const WRITES = `#!${python} -I
import os, sys
found = []
for top, folders, _ in os.walk('/'):
    folders[:] = [one for one in folders if os.path.join(top, one) not in ('/proc', '/sys', '/usr', '/etc')]
    try:
        with open(os.path.join(top, 'made-up-file'), 'w') as file: file.write('x')
        room = os.statvfs(top)
        found.append((os.stat(top).st_dev, room.f_blocks * room.f_frsize))
        print('wrote', top, room.f_blocks * room.f_frsize, file=sys.stderr)
    except OSError: pass
`

test.runIf(findBwrap().ok)(
  'no program of a desktop can write a file on this computer, and HOME, /tmp and /dev/shm hold so much and no more',
  async () => {
    const base = shortFolder()
    try {
      const place = deskPlace(base, 'builder', [], 'desktop')
      prepareDesk(base, place)
      const tools = join(base, 'tools')
      mkdirSync(tools)
      writeFileSync(join(tools, 'screen'), WRITES, { mode: 0o700 })
      const programs = { node: localPrograms().node, screen: join(tools, 'screen'), browser: join(tools, 'browser') } // prettier-ignore
      const files = () => readdirSync(base, { recursive: true, encoding: 'utf8' }).sort()
      const before = files()
      let said = ''
      const box = startBox(
        'builder',
        place,
        {
          ...{ start: startHeld, bwrap: () => findBwrap(), python: () => python, forbidden: [] },
          ...{ programs, processes: realProcesses, store: { made: () => undefined } },
          desktop: { ...DESKTOP_PROGRAMS, ...programs, driver: join(tools, 'driver') },
          units: { ready: () => true, wrap: (_id, command) => command, nameOf: () => 'made-up' },
          log: (text) => void (said = text),
        },
        'desktop',
      )
      expect(await box.ended).toBe('The screen ended by itself.')
      const wrote = new Map(
        [...said.matchAll(/^wrote (\S+) (\d+)$/gm)].map(([, path, bytes]) => [
          path!,
          Number(bytes),
        ]),
      )
      for (const path of ['/home/desk', '/tmp', '/dev/shm']) expect([path, wrote.get(path)]).toEqual([path, ROOM_BYTES]) // prettier-ignore
      expect(wrote.has(place.box)).toBe(false)
      expect(files()).toEqual(before)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  },
)

test('a link in the way to a socket of a desktop, or in its place, is refused, and no handle and no name is left', async () => {
  const base = shortFolder()
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(join(base, 'real'), resolve))
  const handles = () => readdirSync('/proc/self/fd').length
  try {
    const place = deskPlace(base, 'lead', [], 'desktop')
    for (const how of ['folder', 'socket'] as const) {
      prepareDesk(base, place)
      const root = join(base, how)
      const home = join(root, 'home', 'desk')
      mkdirSync(join(root, 'home'), { recursive: true })
      if (how === 'folder') symlinkSync(base, home)
      else {
        mkdirSync(home)
        symlinkSync(join(base, 'real'), join(home, 'rfb.sock'))
      }
      const before = handles()
      expect(() => takeSockets(place, root)).toThrow('something else than its sockets')
      expect(handles()).toBe(before)
      expect(readdirSync(place.paths.folder)).toEqual([])
    }
  } finally {
    server.close()
    rmSync(base, { recursive: true, force: true })
  }
})
