import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { createDeskUnits } from '../../src/desks/box/desk-units.ts'
import { DESK_PROGRAMS } from '../../src/desks/box/start.ts'
import { probeDesk } from '../../src/desks/desk-probe.ts'
import { createDeskStore } from '../../src/desks/desk-store.ts'
import { askToEnd, createDesks } from '../../src/desks/desks.ts'
import { bootId } from '../../src/runtimes/coding/proc.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import { realProcesses } from '../../src/runtimes/score/sandbox/local-ending.ts'
import { startHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import { migrated } from '../engines/engines-helpers.ts'
import { INSTALLATION } from '../score/docker-made-up.ts'
import { ask, DESK_ASKED, DESK_TOP, filtered } from './real-desk.ts'

// The real bwrap, Xvnc and Chrome, on a made-up profile and without the internet. Only the lead runs it (RT.R6-8), with the
// owner's OK: SCORE_TEST_DESK=1 pnpm --filter @score/server test test/desks/desk-real.test.ts

test.skipIf(!DESK_ASKED)(
  'a real desk: on, answers, keeps its rules, off, and nothing is left',
  async () => {
    // A socket needs a short path.
    const base = realpathSync(mkdtempSync(join(DESK_TOP ?? '/tmp', 'desk-')))
    const units = createDeskUnits(realRunTool, INSTALLATION, process.env.XDG_RUNTIME_DIR)
    await units.test()
    const programs = { node: localPrograms().node, ...DESK_PROGRAMS }
    const common = {
      ...{ programs, bwrap: () => findBwrap(), python: () => pdeathsigSupport().python },
      forbidden: [join(homedir(), '.score')],
    }
    const home = mkdtempSync(join(base, 'home-'))
    const probed = await probeDesk({
      ...common,
      ...{ home, runtimeDir: process.env.XDG_RUNTIME_DIR, limited: units.ready },
    })
    expect(probed).toEqual({ ready: true, reason: null })

    const urls: string[] = []
    const proxy = createServer((request, response) => {
      urls.push(request.url!)
      response.setHeader('content-type', 'text/html')
      response.end('<title>Through the proxy</title>')
    })
    proxy.on('connect', (_request, socket) => socket.end('HTTP/1.1 403 no\r\n\r\n'))
    const store = createDeskStore(migrated(), Date.now, bootId)
    const said: string[] = []
    const desks = createDesks({
      ...{ ...common, units, store, start: startHeld, processes: realProcesses, askToEnd },
      ...{ base: () => base, probed: () => probed, sharedAllowed: () => false, inUse: () => false },
      log: (text) => void said.push(text),
      proxy: {
        listen: (_id, path) => new Promise<void>((resolve) => void proxy.listen(path, resolve)),
        close: () => new Promise<void>((resolve) => void proxy.close(() => resolve())),
      },
      clock: { now: Date.now, sleep: (ms, signal) => wait(ms, undefined, { signal }) },
    })
    try {
      await desks.cleanUp()
      const from = performance.now()
      const paths = await desks.open('builder', new AbortController().signal)
      console.info(`a real desk is on after ${Math.round(performance.now() - from)} ms`, said)

      const greeting = await new Promise<string>((resolve) =>
        connect(paths.rfb).once('data', (piece) => resolve(piece.toString())),
      )
      expect(greeting).toMatch(/^RFB 003\.008/)
      const { names, open } = filtered(store.open()[0]!.process.pid)
      expect(open).toEqual([])
      for (const name of ['Xvnc', 'chrome']) expect(names).toContain(name)

      const browser = ask(paths.control)
      const titleOf = async (url: string) => {
        const { targetId } = await browser.say('Target.createTarget', { url })
        await wait(1500)
        const { sessionId } = await browser.say('Target.attachToTarget', {
          targetId,
          flatten: true,
        })
        const expression = '[location.href, document.title, document.body.innerText].join(" ")'
        const { result } = await browser.say(
          'Runtime.evaluate',
          { expression },
          sessionId as string,
        )
        return String((result as { value?: string }).value)
      }
      expect(await titleOf('http://127.0.0.1:8750/')).toContain('Through the proxy')
      expect(urls).toContain('http://127.0.0.1:8750/')
      // The rules file is read: without it the first shows the file and the second Chrome's settings.
      expect(await titleOf('file:///etc/passwd')).not.toContain('root:')
      expect(await titleOf('chrome://version')).not.toContain('--user-data-dir')
      browser.close()

      const [row] = store.open()
      const cgroup = readFileSync(`/proc/${row!.process.pid}/cgroup`, 'utf8')
      expect(cgroup).toContain('-d-')
      expect(await desks.stop('builder')).toBe('gone')
      expect(store.open()).toEqual([])
      expect(realProcesses.lives(row!.process)).toBe(false)
      await expect.poll(() => units.list()).toEqual([])
    } finally {
      await desks.close()
      rmSync(base, { recursive: true, force: true })
    }
  },
  120_000,
)
