import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createDeskUnits } from '../../src/desks/box/desk-units.ts'
import { DESK_PROGRAMS } from '../../src/desks/box/start.ts'
import { createDeskStore } from '../../src/desks/desk-store.ts'
import { askToEnd, createDesks, type DesksDeps } from '../../src/desks/desks.ts'
import { bootId } from '../../src/runtimes/coding/proc.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import { realProcesses } from '../../src/runtimes/score/sandbox/local-ending.ts'
import { startHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import { migrated } from '../engines/engines-helpers.ts'
import { INSTALLATION } from '../score/docker-made-up.ts'

// For the tests that start the real bwrap, Xvnc and Chrome. Only the lead runs those, with the owner's OK:
// SCORE_TEST_DESK=1 (docs/briefs/RT.R6-8-live-checks.md).

export const DESK_ASKED = process.env.SCORE_TEST_DESK === '1'
/** Where these tests make their folders: scripts/screen-check.ts gives one that it takes away again. */
export const DESK_TOP = process.env.SCORE_TEST_DESK_TOP

/** One answer from the browser's control line. */
export function ask(path: string) {
  const socket = connect(path)
  const waiting = new Map<number, (answer: { result?: Record<string, unknown> }) => void>()
  let text = ''
  let id = 0
  socket.on('data', (piece: Buffer) => {
    const parts = (text + piece.toString('utf8')).split('\0')
    text = parts.pop()!
    for (const part of parts) {
      const answer = JSON.parse(part) as { id?: number; result?: Record<string, unknown> }
      if (answer.id !== undefined) waiting.get(answer.id)?.(answer)
    }
  })
  const say = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<Record<string, unknown>>((resolve) => {
      id += 1
      waiting.set(id, ({ result }) => resolve(result ?? {}))
      socket.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`) // prettier-ignore
    })
  /** What a script in a new tab at this address says. */
  async function inPage(url: string, expression: string): Promise<string> {
    const { targetId } = await say('Target.createTarget', { url })
    await wait(1500)
    const { sessionId } = await say('Target.attachToTarget', { targetId, flatten: true })
    const how = { expression, awaitPromise: true, returnByValue: true }
    const { result } = await say('Runtime.evaluate', how, sessionId as string)
    await say('Target.closeTarget', { targetId })
    return String((result as { value?: unknown } | undefined)?.value)
  }
  return { say, inPage, close: () => socket.destroy() }
}

export async function realPrograms() {
  const units = createDeskUnits(realRunTool, INSTALLATION, process.env.XDG_RUNTIME_DIR)
  await units.test()
  const forbidden = [join(homedir(), '.score')]
  const programs = { node: localPrograms().node, ...DESK_PROGRAMS }
  const bwrap = () => findBwrap()
  const python = () => pdeathsigSupport().python
  return { units, common: { programs, bwrap, python, forbidden } }
}

/** Real desks beside a folder of their own. `proxy` is the test's. */
export async function realDesks(proxy: DesksDeps['proxy'], more: Partial<DesksDeps> = {}) {
  // A socket needs a short path.
  const base = realpathSync(mkdtempSync(join(DESK_TOP ?? '/tmp', 'desk-')))
  const { units, common } = await realPrograms()
  const store = createDeskStore(migrated(), Date.now, bootId)
  const said: string[] = []
  const desks = createDesks({
    ...{ ...common, units, store, start: startHeld, processes: realProcesses, askToEnd, proxy },
    base: () => base,
    probed: () => ({ ready: true, reason: null }),
    ...{ sharedAllowed: () => true, inUse: () => false, log: (text) => void said.push(text) },
    clock: { now: Date.now, sleep: (ms, signal) => wait(ms, undefined, { signal }) },
    ...more,
  })
  await desks.cleanUp()
  const close = async () => {
    await desks.close()
    rmSync(base, { recursive: true, force: true })
  }
  return { desks, store, said, base, units, common, close }
}
