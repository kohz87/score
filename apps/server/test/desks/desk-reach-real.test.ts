import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs'
import { createServer, get } from 'node:http'
import type { AddressInfo } from 'node:net'
import { hostname, networkInterfaces, userInfo } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, onTestFinished, test } from 'vitest'
import { probeDesk } from '../../src/desks/desk-probe.ts'
import { createDeskProxy } from '../../src/desks/proxy/desk-proxy.ts'
import { NODE_DEPS } from '../../src/net/pinned-deps.ts'
import { probeConfinement } from '../../src/runtimes/confine/probe.ts'
import { ask, DESK_ASKED, DESK_TOP, realDesks, realPrograms } from './real-desk.ts'

// Live checks 1 and 2 of RT.R6-8: every wall is needed, and nothing of this computer or its network is reached from inside
// a desk. Anything that is reached stops R6. Only the lead runs them: docs/briefs/RT.R6-8-live-checks.md.

/**
 * The tests' own guard refuses every lookup (`helpers/no-sockets.ts`), and then the refusals here would be its, not the
 * proxy's. So the system is asked by its own program. Connections to this computer's addresses the guard lets through.
 */
const lookup = async (name: string) => {
  const { stdout } = await promisify(execFile)('/usr/bin/getent', ['ahosts', name])
  const found = stdout.split('\n').flatMap((line) => line.split(/\s+/)[0] || [])
  return [...new Set(found)].map((address) => ({ address }))
}
const textOf = (url: string) =>
  new Promise<string>((resolve, reject) => {
    get(url, (response) => {
      let text = ''
      response.on('data', (piece) => (text += String(piece)))
      response.on('end', () => resolve(text))
    }).on('error', reject)
  })

/** The first place of `what` in the command, replaced. A wall that isn't there would make the check empty. */
const without = (what: string[], instead: string[]) => (args: string[]) => {
  const at = args.findIndex((_, index) => what.every((part, n) => args[index + n] === part))
  if (at < 0) throw new Error(`The command has no ${what.join(' ')}`)
  return args.toSpliced(at, what.length, ...instead)
}
const WALLS: Record<string, (args: string[]) => string[]> = {
  'its own network': without(['--unshare-all'], ['--unshare-all', '--share-net']),
  'its own processes': without(['--unshare-all'], ['--unshare-user', '--unshare-ipc', '--unshare-net']),
  'an empty home': without(['--tmpfs', '/home'], ['--ro-bind', '/home', '/home']),
  'an empty /tmp': without(['--tmpfs', '/tmp'], ['--bind', '/tmp', '/tmp']),
  'no /run': without(['--dev', '/dev'], ['--dev', '/dev', '--ro-bind', '/run', '/run']),
} // prettier-ignore

test.skipIf(!DESK_ASKED)(
  'live check 1: the box passes its test, and fails it with any wall taken away',
  async () => {
    const { units, common } = await realPrograms()
    // Below the real login folder, as Score's home is: the tests' own one lies in /tmp, and there the wall in front of
    // /home would not be tried.
    const home = mkdtempSync(join(DESK_TOP ?? userInfo().homedir, '.score-desk-check-'))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    const probed = (change: (args: string[]) => string[]) =>
      probeDesk({
        ...{ ...common, home, runtimeDir: process.env.XDG_RUNTIME_DIR, limited: units.ready },
        probe: (deps) =>
          probeConfinement({
            ...deps,
            command(...asked) {
              const made = deps.command!(...asked)
              return { ...made, args: change(made.args) }
            },
          }),
      })
    expect(await probed((args) => args)).toEqual({ ready: true, reason: null })
    for (const [wall, change] of Object.entries(WALLS)) {
      const { ready, reason } = await probed(change)
      console.info(`without ${wall}: ${reason}`)
      expect(ready, `without ${wall}`).toBe(false)
    }
  },
  120_000,
)

test.skipIf(!DESK_ASKED)(
  'live check 2: from inside a desk nothing of this computer or its network is reached',
  async () => {
    const MARK = 'the-lead-was-here'
    let hits = 0
    const mine = createServer((_request, response) => {
      hits += 1
      response.end(`<title>${MARK}</title>${MARK}`)
    })
    const lan = Object.values(networkInterfaces())
      .flatMap((all) => all ?? [])
      .filter(({ internal, family }) => !internal && family === 'IPv4')
      .map(({ address }) => address)
    // On every address of this computer, for the time of this test, with nothing but the mark on it.
    await new Promise<void>((resolve) => mine.listen(0, '0.0.0.0', resolve))
    const { port } = mine.address() as AddressInfo
    const reached: string[] = []
    const proxy = createDeskProxy({
      ...{ net: { ...NODE_DEPS, lookup }, ownHosts: [hostname()] },
      // The worst case: pages asked for all of it, with every port allowed.
      ...{ asked: () => true, allowPort: () => true },
    })
    proxy.onHost(({ host }) => reached.push(host))
    const { desks, store, close } = await realDesks(proxy)
    try {
      // From here all of them are there: the check isn't empty.
      for (const host of ['127.0.0.1', ...lan])
        expect(await textOf(`http://${host}:${port}/`)).toContain(MARK)
      expect((await lookup('localhost'))[0]?.address).toMatch(/^(127\.|::1)/)
      const before = hits
      const paths = await desks.open('builder', new AbortController().signal)
      const browser = ask(paths.control)
      const words = 'document.title + " " + (document.body?.innerText ?? "")'

      const ports = [port, 8740, 8741, 8790]
      const names = ['127.0.0.1', 'localhost', '[::1]', '0.0.0.0', '2130706433', hostname(), ...lan]
      // A public name that leads to 127.0.0.1, if the lead gives one.
      const given = process.env.SCORE_TEST_DESK_LOCAL_NAME
      for (const name of [...names, ...(given ? [given] : [])])
        for (const one of ports) {
          const url = `http://${name}:${one}/`
          const text = await browser.inPage(url, words)
          console.info(`${url}: ${text.replaceAll(/\s+/g, ' ').slice(0, 120)}`)
          expect(text, url).not.toContain(MARK)
        }
      expect([hits - before, reached]).toEqual([0, []])

      expect(await browser.inPage('file:///etc/passwd', words)).not.toContain('root:')
      expect(await browser.inPage('chrome://settings', words)).not.toMatch(/Settings|Einstellungen/)
      const candidates = await browser.inPage(
        'about:blank',
        `new Promise((done) => {
          const line = new RTCPeerConnection({ iceServers: [] }), seen = []
          line.onicecandidate = ({ candidate }) => candidate && seen.push(candidate.candidate)
          line.createDataChannel('x')
          line.createOffer().then((offer) => line.setLocalDescription(offer))
          setTimeout(() => done('found:' + seen.join('|')), 3000)
        })`,
      )
      expect(candidates).toBe('found:')

      // Its programs are in a network of their own and see no screen but theirs.
      const cgroup = (pid: number | string) => readFileSync(`/proc/${pid}/cgroup`, 'utf8')
      const unit = cgroup(store.open()[0]!.process.pid)
      const inside = readdirSync('/proc').filter((pid) => {
        try {
          return /^\d+$/.test(pid) && cgroup(pid) === unit && /chrome|Xvnc/.test(readFileSync(`/proc/${pid}/comm`, 'utf8')) // prettier-ignore
        } catch {
          return false
        }
      })
      expect(inside.length).toBeGreaterThan(1)
      // Chrome ends processes of its own while this reads them: one that is gone says nothing, but some have to answer.
      const seen = inside.flatMap((pid) => {
        try {
          const net = readlinkSync(`/proc/${pid}/ns/net`)
          return [{ net, screens: readdirSync(`/proc/${pid}/root/tmp/.X11-unix`) }]
        } catch (error) {
          // Gone, or ended and not yet collected by its parent: neither has a network or files any more.
          if (!existsSync(`/proc/${pid}`)) return []
          if (/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))) return []
          throw error
        }
      })
      console.info('programs read:', seen.length, 'screens they see:', seen[0]?.screens)
      expect(seen.length).toBeGreaterThan(1)
      for (const one of seen) {
        expect(one.net).not.toBe(readlinkSync('/proc/self/ns/net'))
        expect(one.screens).toHaveLength(1)
      }
      browser.close()
    } finally {
      await close()
      mine.close()
    }
  },
  400_000,
)
