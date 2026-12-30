import type { ApprovalChoice } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { createFakeBrowser, type FakeBrowser } from '../../src/desks/browser/fake-browser.ts'
import type { FakeWeb } from '../../src/desks/browser/fake-pages.ts'
import { createBrowser } from '../../src/desks/browser/page.ts'
import type { Browser } from '../../src/desks/browser/types.ts'
import { createWire, type Wire } from '../../src/desks/browser/wire.ts'
import { getScoreAgent } from '../../src/domain/score-agents/store.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import {
  createBrowserDesks,
  type BrowserDesks,
  type DeskPart,
  type DeskQuestions,
} from '../../src/runtimes/score/browser-desks.ts'
import { createBrowserTool } from '../../src/runtimes/score/tools/browser.ts'
import { createDesktopTool } from '../../src/runtimes/score/tools/desktop.ts'
import { DESKTOP_DESCRIPTIONS } from '../../src/runtimes/score/tools/desktop-call.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import type { Place, ToolResult } from '../../src/runtimes/score/tools/types.ts'
import { afterEach } from 'vitest'
import { SHORT } from '../desks/browser/helpers.ts'
import { copyOf, rows } from './engine-helpers.ts'
import { DOCKER, gateOn, tick, type OpenRun } from './gate-helpers.ts'

// The real gate, database, browser client and runner; the desk, the web and the person are made up.

export const BROWSER_TOOLS = [
  'browser_open',
  'browser_read',
  'browser_look',
  'browser_act',
  'browser_close',
] as const
const NAMES = nameTable([
  ...BROWSER_TOOLS,
  'web_fetch',
  ...DESKTOP_DESCRIPTIONS.map(([name]) => name),
])

const wires: Wire[] = []
afterEach(() => {
  for (const wire of wires.splice(0)) wire.close()
})

/** Desks whose browsers are made up, and whose lease is a word of the test. */
export function madeUpDesks(web?: FakeWeb) {
  const open = new Map<string, { browser: Browser; fake: FakeBrowser }>()
  const driving = new Set<string>()
  /** How often a person took the desk. */
  const taken = new Map<string, number>()
  /** What `taken` said at a session's last action. */
  const seen = new Map<string, number | undefined>()
  /** What it said when a session was told of a person. */
  const heard = new Map<string, number | undefined>()
  const waiting = new Set<() => void>()
  const stopped: string[] = []
  let desks!: Pick<BrowserDesks, 'mayLeave'>
  const state = { unready: null as string | null }
  const part: DeskPart = {
    unready: () => state.unready,
    async open(id) {
      const found = open.get(id)
      if (found) return found.browser
      const fake = createFakeBrowser(web)
      const wire = createWire(fake.socket)
      wires.push(wire)
      const browser = createBrowser(wire, {
        onLeave: (from, to) => desks.mayLeave(id, from, to),
        onClosed: () => undefined,
        waits: SHORT,
      })
      open.set(id, { browser, fake })
      return browser
    },
    running: (id) => open.get(id)?.browser ?? null,
    async act(id, user, signal, work) {
      if (driving.has(id)) return null
      const before = taken.get(id)
      const key = `${id} ${user.agentId} ${user.sessionId}`
      const personWas = seen.has(key) && seen.get(key) !== before
      seen.set(key, before)
      const told = personWas && heard.get(key) === before
      const answer = await work({ browser: open.get(id)!.browser, signal, personWas, told })
      return taken.get(id) === before ? { whole: true, answer } : { whole: false }
    },
    operate: () => Promise.reject(new Error('These desks are browsers')),
    async waitForAgent(id, signal) {
      while (driving.has(id)) {
        signal.throwIfAborted()
        await new Promise<void>((resolve) => {
          waiting.add(resolve)
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
    },
    personDrives: (id) => driving.has(id),
    told: (id, user) => void heard.set(`${id} ${user.agentId} ${user.sessionId}`, taken.get(id)),
    done: (id) => (driving.has(id) ? Promise.resolve() : part.stop(id)),
    stop: (id) => {
      stopped.push(id)
      open.delete(id)
      return Promise.resolve()
    },
  }
  return {
    ...{ part, open, stopped, state },
    join: (made: Pick<BrowserDesks, 'mayLeave'>) => void (desks = made),
    take(id: string) {
      driving.add(id)
      taken.set(id, (taken.get(id) ?? 0) + 1)
    },
    handBack(id: string) {
      driving.delete(id)
      for (const wake of waiting) wake()
      waiting.clear()
    },
  }
}

export const setScreen = (made: ReturnType<typeof copyOf>, agentId: string, on = true) =>
  void made.db.sqlite
    .prepare('UPDATE agent_profiles SET screen = ? WHERE id = ?')
    .run(Number(on), agentId)

export function browserWorld({
  web,
  folder = DOCKER.folder,
  made = copyOf(),
  partOf,
}: {
  web?: FakeWeb
  folder?: string
  made?: ReturnType<typeof copyOf>
  /** Desks of the test's own instead of those of `madeUpDesks`. */
  partOf?: (questions: DeskQuestions) => DeskPart
} = {}) {
  for (const id of ['builder', 'reviewer']) setScreen(made, id)
  const home: Place = { ...DOCKER, folder }
  const placeOf = (sqlite: DatabaseSync, id: string) => (getScoreAgent(sqlite, id) ? home : null)
  const desks = madeUpDesks(web)
  const part = partOf
    ? partOf({
        mayLeave: (...asked) => memory.mayLeave(...asked),
        allowPort: (...asked) => memory.allowPort(...asked),
      })
    : desks.part
  const memory: BrowserDesks = createBrowserDesks({
    ...{ db: made.db, part, placeOf },
    ownRight: () => null,
  })
  desks.join(memory)
  const world = gateOn(made, { placeOf, browser: memory })
  const pictures: Buffer[] = []
  const store = { full: false }
  const paused: string[] = []
  const common = {
    sessionOf: (runId: string) =>
      String(rows(made.db, 'SELECT session_id FROM runs WHERE id = ?', runId)[0]!['session_id']),
    keepPicture: (png: Buffer) => (store.full ? null : `media-${pictures.push(png)}`),
    toolText: (bytes: Buffer) => toolText(bytes, redactKeys),
    clock: world.clock,
    paused: (runId: string) => void paused.push(`paused ${runId}`),
    resume: (runId: string) => {
      paused.push(`resumed ${runId}`)
      return Promise.resolve()
    },
  }
  const runner = createBrowserTool({ ...{ part, desks: memory }, ...common })
  const desktop = createDesktopTool({ part, ...common })
  let step = 0
  /** One call, as the loop makes it. `between` runs after the gate said yes, before the tool. */
  async function call(
    run: OpenRun,
    name: string,
    args: object = {},
    more: { signal?: AbortSignal; between?: () => void } = {},
  ): Promise<ToolResult & { refused?: true }> {
    const { signal = new AbortController().signal } = more
    step += 1
    const requestId = `${run.runId}:${step}:1`
    const answer = await world.gate.ask(
      { requestId, runId: run.runId, step, call: 1, name, args },
      { ...run, place: home, table: NAMES },
      signal,
    )
    if (answer.do !== 'run')
      return { state: 'error', text: 'text' in answer ? answer.text : answer.do, refused: true }
    more.between?.()
    const { tool } = answer.allowed.call
    const result = await (tool === 'browser' || tool === 'desktop'
      ? (tool === 'browser' ? runner : desktop).run(answer.allowed, signal)
      : { state: 'ok' as const, text: 'A page as text.' })
    world.gate.ended(requestId, result.state)
    return result
  }
  /** The same, and the person answers its card. */
  async function answered(run: OpenRun, choice: ApprovalChoice, name: string, args: object = {}) {
    const going = call(run, name, args)
    const before = world.cards().length
    for (let i = 0; i < 50 && world.cards().length === before; i++) await tick(1)
    await world.answer(choice)
    return going
  }
  const pending = () => world.cards().filter((card) => card['status'] === 'pending')
  /** The number of an element of the last reading. */
  const refOf = (text: string, name: string): string => {
    const found = new RegExp(`^(e\\d+) .*“${name}”`, 'm').exec(text)
    if (!found) throw new Error(`no ${name} in ${text}`)
    return found[1]!
  }
  return {
    ...world,
    ...{ made, desks, memory, pictures, store, paused, call, answered, pending, refOf },
    fakeOf: (id: string) => desks.open.get(id)!.fake,
  }
}
export type BrowserWorld = ReturnType<typeof browserWorld>
