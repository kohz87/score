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
/**
 * Tries every folder that it sees but those of the kernel, and says in which mounts it could write and how much each holds. Of a
 * mount that is read-only as a whole it tries the top alone: a computer with much in /usr took longer than a screen may.
 */
const WRITES = `#!${python} -I
import os, re, sys
found = {}
def folders():
    # A space, a tab, a line end and a backslash are written there as \\040 and so on.
    plain = lambda name: re.sub(r'\\\\([0-7]{3})', lambda code: chr(int(code[1], 8)), name)
    with open('/proc/self/mountinfo') as file: mounts = [plain(line.split()[4]) for line in file]
    for mount in sorted(set(mounts)):
        if (mount + '/').startswith('/proc/'): continue
        if not os.path.lexists(mount): print('lost', mount, file=sys.stderr)
        if not os.path.isdir(mount): continue
        for top, inside, _ in os.walk(mount):
            # The mounts in it have their own turn.
            inside[:] = [] if os.statvfs(top).f_flag & os.ST_RDONLY else [name for name in inside if not os.path.ismount(os.path.join(top, name))]
            yield top
for top in folders():
    try:
        with open(os.path.join(top, 'made-up-file'), 'w') as file: file.write('x')
    except OSError: continue
    while not os.path.ismount(top): top = os.path.dirname(top)
    room = os.statvfs(top)
    found[top] = room.f_blocks * room.f_frsize
for top in found: print('wrote', top, found[top], file=sys.stderr)
`

test.runIf(findBwrap().ok)(
  'no program of a desktop can write a file on this computer, and HOME, /tmp and /dev/shm hold so much and no more',
  async () => {
    const base = shortFolder()
    try {
      const place = deskPlace(base, 'builder', [], 'desktop')
      prepareDesk(base, place)
      // The box shows it under its own name, which the list of mounts writes in another way.
      const tools = join(base, 'made-up tools')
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
      // A mount that the program doesn't find is one that it didn't try.
      expect(said).not.toMatch(/^lost /m)
      const wrote = [...said.matchAll(/^wrote (\S+) (\d+)$/gm)].map(([, path, bytes]) => [path, Number(bytes)]) // prettier-ignore
      expect(wrote.sort(), said).toEqual(
        ['/dev/shm', '/home', '/tmp'].map((path) => [path, ROOM_BYTES]),
      )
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
