import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs' // prettier-ignore
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { DESKTOP_PROGRAMS, ROOM_BYTES } from '../../../src/desks/box/desktop.ts'
import { chromeOnDesktop } from '../../../src/desks/box/start.ts'
import { createAppWays } from '../../../src/desks/app-ways.ts'
import { probeDesktop } from '../../../src/desks/desk-probe.ts'
import { openThere } from '../../../src/desks/desktop/actions.ts'
import { createDesktop } from '../../../src/desks/desktop/desktop.ts'
import { createDriverLine } from '../../../src/desks/desktop/driver-line.ts'
import { createDriverKeeper } from '../../../src/desks/desktop/driver/keeper.ts'
import { DRIVER_PIN } from '../../../src/desks/desktop/driver/pin.ts'
import type { DesktopWindow } from '../../../src/desks/desktop/types.ts'
import { createDeskProxy } from '../../../src/desks/proxy/desk-proxy.ts'
import { NODE_DEPS } from '../../../src/net/pinned-deps.ts'
import { localPrograms } from '../../../src/runtimes/confine/open-bound.ts'
import { realProcesses } from '../../../src/runtimes/score/sandbox/local-ending.ts'
import { filtered, inBox, realDesks } from '../real-desk.ts'

// The real bwrap, Xvnc, window manager and driver, without the internet. Never in the normal run: only whoever has a driver names
// it, SCORE_TEST_DESKTOP_DRIVER=/full/path pnpm --filter @score/server test test/desks/desktop/desktop-real.test.ts
// With SCORE_TEST_DESKTOP_PICTURES=<folder> the pictures are kept there.

const driver = process.env.SCORE_TEST_DESKTOP_DRIVER
const keep = process.env.SCORE_TEST_DESKTOP_PICTURES
const signal = new AbortController().signal
const step = { signal, personWaits: () => false }
const LINES = 'Größe 日本, naïve €5\n"quotes" $HOME \\ ~ {[|]}\n\tend'

test.skipIf(!driver)(
  'a real desktop: starts, is seen and operated, typing stops between two parts, and nothing is left',
  async () => {
    const programs = { ...DESKTOP_PROGRAMS, node: localPrograms().node, driver: driver! }
    const proxy = { listen: (_id: string, path: string) => Promise.resolve(writeFileSync(path, '')), close: () => Promise.resolve() } // prettier-ignore
    // As Score has it after a press: in its home, compared and copied at each start.
    const home = mkdtempSync(join(tmpdir(), 'driver-home-'))
    mkdirSync(join(home, 'desktop-driver'))
    copyFileSync(driver!, join(home, 'desktop-driver', 'driver-' + DRIVER_PIN.version))
    const keeper = createDriverKeeper({ home, onError: console.error })
    const { desks, store, base, units, common, said, close } = await realDesks(proxy, {
      ...{ desktop: { ...programs, driver: null }, giveDriver: keeper.give },
      kindOf: () => 'desktop',
    })
    const took = (what: string, from: number) =>
      console.info(what + ': ' + Math.round(performance.now() - from) + ' ms')
    try {
      const probed = await probeDesktop({
        ...{ ...common, programs, home: mkdtempSync(join(base, 'home-')) },
        ...{ runtimeDir: process.env.XDG_RUNTIME_DIR, limited: units.ready },
      })
      expect(probed).toEqual({ ready: true, reason: null })
      let from = performance.now()
      const paths = await desks.open('builder', signal)
      took('a real desktop is on', from)
      /** HOME of the desktop that is on, seen from outside: it is in the box's memory alone. */
      const homeNow = () => {
        const { pid } = inBox(store.open()[0]!.process.pid).find(({ name }) => name === 'Xvnc')!
        return `/proc/${pid}/root/home/desk`
      }
      const onDisk = () => readdirSync(join(base, 'desks'), { recursive: true }).sort()
      const files = onDisk()
      let line = createDriverLine(connect(paths.control))
      let desktop = createDesktop(line)

      let shots = 0
      const look = async () => {
        const from = performance.now()
        const picture = await desktop.look(step)
        took('a picture as ' + picture.type + ' of ' + picture.bytes.length + ' bytes', from)
        const name = 'desktop-' + String((shots += 1)) + '.' + picture.type.slice(6)
        if (keep) writeFileSync(join(keep, name), picture.bytes)
        return picture
      }
      await look()
      from = performance.now()
      await desktop.open('/usr/bin/xfce4-terminal', ['--disable-server', '--working-directory=/home/desk'], step) // prettier-ignore
      took('a program is opened', from)
      let windows: DesktopWindow[] = []
      await expect.poll(async () => (windows = await desktop.windows(step)).length).toBe(1)
      expect(windows[0]!.title).toContain('Terminal')
      const middle = { x: windows[0]!.x + 200, y: windows[0]!.y + 200 }
      await wait(1000)
      await desktop.front(windows[0]!, step)
      await desktop.click(middle, {}, step)
      const file = (name: string) => {
        try {
          return readFileSync(join(homeNow(), name), 'utf8')
        } catch {
          return null
        }
      }
      const text = LINES.replace('\t', ' ')
      from = performance.now()
      await desktop.type("cat > typed <<'END'\n" + text + '\nEND\n', step)
      took('typed ' + text.length + ' characters', from)
      await expect.poll(() => file('typed')).toBe(text + '\n')

      // A long one, all of letters that aren't on the keyboard: stopped in the middle, within the time of one part.
      let person = false
      let asked = 0
      const long = desktop
        .type("cat > long <<'END'\n" + 'äöü日'.repeat(100), { signal, personWaits: () => person })
        .catch((error: unknown) => error as Error)
      await wait(1500)
      person = true
      asked = performance.now()
      expect(await long).toMatchObject({ why: 'stopped' })
      took('typing stopped', asked)
      expect(performance.now() - asked).toBeLessThan(2000)
      console.info(((await long) as Error).message)
      await desktop.key('c', ['ctrl'], step)

      // The person's turn is over: a new line, the same desktop.
      desktop.close()
      line = createDriverLine(connect(paths.control))
      desktop = createDesktop(line)
      await desktop.type('clear; env > env; id > id; ls -a /run /home > seen 2>&1; cat /proc/net/dev > net\n', step) // prettier-ignore
      await expect.poll(() => file('net')).toContain('lo:')
      expect(file('env')).toMatch(/^DBUS_SESSION_BUS_ADDRESS=unix:path=\/home\/desk\/bus$/m)
      expect(file('env')).toMatch(/^DISPLAY=:1/m)
      expect(file('net')!.trim().split('\n')).toHaveLength(3)
      expect(file('seen')).toContain("cannot access '/run'")
      // A double click chooses a word, and the middle button puts it in: the clipboard works, in the box.
      const word = { x: windows[0]!.x + 30, y: windows[0]!.y + 35 }
      await desktop.type('clear; echo CHOSEN not; cat > chosen\n', step)
      await wait(500)
      await desktop.click(word, { double: true }, step)
      await desktop.click(middle, { button: 'middle' }, step)
      await wait(200)
      await desktop.key('return', [], step)
      await desktop.key('d', ['ctrl'], step)
      await expect.poll(() => file('chosen')).toBe('CHOSEN\n')
      await desktop.scroll(middle, 'up', 3, step)
      await desktop.click(middle, { button: 'right' }, step)
      await wait(300)
      await look()
      await desktop.key('escape', [], step)
      const { x, y } = windows[0]!
      await desktop.drag({ x: x + 300, y: y - 10 }, { x: x + 500, y: y + 200 }, step)
      await expect.poll(async () => (await desktop.windows(step))[0]!.x).toBeGreaterThan(x + 100)
      await look()
      await expect(line.call('clipboard_read' as never, {}, signal)).rejects.toMatchObject({ why: 'refused' }) // prettier-ignore

      // A program that never stops writing gets “no space left”, and the desktop goes on.
      await desktop.type(
        'clear; head -c 600M /dev/zero > big; s=$(stat -c %s big); rm big; echo $s > size\n',
        step,
      )
      await expect.poll(() => file('size'), { timeout: 20_000 }).toMatch(/^\d+\n$/)
      const size = Number(file('size'))
      expect(size).toBeGreaterThan(400 * 1024 ** 2)
      expect(size).toBeLessThanOrEqual(ROOM_BYTES)
      console.info('a program could write ' + String(Math.round(size / 1024 ** 2)) + ' MB')
      await look()
      expect(onDisk()).toEqual(files)

      const [row] = store.open()
      const { names, open } = filtered(row!.process.pid)
      expect(open).toEqual([])
      for (const name of ['bwrap', 'Xvnc', 'xfwm4', 'dbus-daemon', 'driver', 'xfce4-terminal'])
        expect(names).toContain(name)
      console.info('all with the filter for the keyring: ' + names.join(', '))
      expect(await desks.stop('builder')).toBe('gone')
      expect(realProcesses.lives(row!.process)).toBe(false)
      await expect.poll(() => units.list()).toEqual([])

      // Whatever of it ends takes all of it along. Here the window manager, by a program inside.
      const again = await desks.open('builder', signal)
      expect(dirname(again.control)).toBe(dirname(paths.control))
      expect(file('typed')).toBe(null)
      desktop = createDesktop(createDriverLine(connect(again.control)))
      await desktop.open('/usr/bin/pkill', ['xfwm4'], step).catch(() => undefined)
      await expect.poll(() => desks.pathsOf('builder')).toBe(null)
      await expect.poll(() => store.open()).toEqual([])
      expect(desks.state('builder')).toMatchObject({ state: 'off' })
    } finally {
      console.info(said)
      await close()
      rmSync(home, { recursive: true, force: true })
    }
  },
  120_000,
)

test.skipIf(!driver)(
  'a real desktop shows the app it was lent in Chrome, and reaches nothing else',
  async () => {
    const asked: string[] = []
    const app = createServer((request, response) => {
      asked.push(request.url ?? '')
      response.setHeader('content-type', 'text/html')
      response.end('<title>Made-up app</title><h1>Orders</h1><button style="position:fixed;inset:200px" onclick="fetch(\'/pressed\')">Send</button>') // prettier-ignore
    })
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve))
    const { port } = app.address() as AddressInfo
    const apps = createAppWays(() => true)
    const site = 'http://localhost:3000'
    apps.lend('builder', { site, connect: () => Promise.resolve(connect(port, '127.0.0.1')) })
    const proxy = createDeskProxy({
      ...{ net: NODE_DEPS, ownHosts: [], apps },
      ...{ asked: () => false, allowPort: () => false },
    })
    const programs = { ...DESKTOP_PROGRAMS, node: localPrograms().node, driver: driver! }
    const kind = { desktop: programs, kindOf: () => 'desktop' as const }
    const { desks, store, close } = await realDesks(proxy, kind)
    try {
      const paths = await desks.open('builder', signal)
      const desktop = createDesktop(createDriverLine(connect(paths.control)))
      const { program, args } = chromeOnDesktop(`${site}/orders`)
      await openThere(desktop, { program, args }, step)
      let windows: DesktopWindow[] = []
      await expect
        .poll(async () => (windows = await desktop.windows(step)).map(({ title }) => title), {
          timeout: 20_000,
        }) // prettier-ignore
        .toContainEqual(expect.stringContaining('Made-up app'))
      // Its title is there before it is drawn.
      await wait(500)
      expect(asked).toContain('/orders')
      const inside = filtered(store.open()[0]!.process.pid)
      expect(inside.open).toEqual([])
      expect(inside.names).toContain('chrome')
      const picture = await desktop.look(step)
      if (keep) writeFileSync(join(keep, 'desktop-app.' + picture.type.slice(6)), picture.bytes)
      const { x, y, width, height } = windows[0]!
      await desktop.click(
        { x: x + Math.round(width / 2), y: y + Math.round(height / 2) + 30 },
        {},
        step,
      )
      await expect.poll(() => asked).toContain('/pressed')
      const before = asked.length
      const other = chromeOnDesktop(`http://127.0.0.1:${port}/direct`)
      await openThere(desktop, other, step)
      await wait(3000)
      expect(asked.slice(before)).not.toContain('/direct')
      if (keep) writeFileSync(join(keep, 'desktop-other.png'), (await desktop.look(step)).bytes)
    } finally {
      await close()
      app.close()
    }
  },
  120_000,
)
