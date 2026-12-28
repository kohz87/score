import type { Duplex } from 'node:stream'
import type { ScoreDb } from '../db/index.ts'
import type {
  DeskPart,
  DeskQuestions,
  DeskStep,
  DeskUser,
} from '../runtimes/score/browser-desks.ts'
import { inTime } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import type { AppWays } from './app-ways.ts'
import { createBrowserLines } from './browser-lines.ts'
import type { BrowserWaits } from './browser/types.ts'
import type { DeskKeeper, DesksDeps } from './desks.ts'
import { createAskedHosts } from './proxy/asked-hosts.ts'
import type { DeskProxyDeps } from './proxy/desk-proxy.ts'
import { createScoreLease } from './score-lease.ts'
import { createDeskScreens, type DeskScreens } from './screen-port.ts'
import { createSharedTurns } from './shared-turns.ts'
import { DeskError, SHARED_DESK, type DeskId } from './types.ts'
import type { BotScreenOptions } from './view/types.ts'

// Joins the parts of a desk: the box, the way out of it, Score's line to its browser, who drives it, and what a page shows
// of it. Live mode and fake mode differ in what is handed in here, and in nothing else.

const CLOSE_MS = 10_000
const WENT_OFF = 'The screen went off. Open the page again.'

export interface DeskJoinDeps {
  db: ScoreDb
  clock: Clock
  /** The desks themselves. They start and close the way out. */
  keeper(this: void, parts: Pick<DesksDeps, 'inUse' | 'proxy'>): DeskKeeper
  /** The way out of them. */
  proxy(this: void, parts: Pick<DeskProxyDeps, 'asked' | 'allowPort' | 'apps'>): DesksDeps['proxy']
  /** Fake mode and tests: the browser's control line, and the viewer's. */
  connect?(this: void, controlSocket: string): Duplex
  /** Tests: shorter ones. */
  waits?: BrowserWaits
  viewer?: Pick<BotScreenOptions, 'connect' | 'clock' | 'uid'>
  nameOf(this: void, agentId: string): string
  /** The desks that are for an app instead of the web. */
  apps?: AppWays
  onError(this: void, error: unknown): void
}

export interface JoinedDesks {
  /** For the tools. `unready`: why no desk can start here at all, or null. */
  part(this: void, questions: DeskQuestions, unready: DeskPart['unready']): DeskPart
  /** For those that work on an app: nobody's rights for the web count at such a desk. */
  appPart(this: void, unready: DeskPart['unready']): DeskPart
  screens: DeskScreens
  keeper: DeskKeeper
  /** The agent was removed: no turn of it gets the shared browser any more. */
  agentGone(agentId: string): void
  /** Take-overs are handed back, then the desks go off, then the lines and the way out. */
  close(): Promise<void>
}

export function joinDesks(deps: DeskJoinDeps): JoinedDesks {
  const { db, clock, apps, onError } = deps
  const closing = new AbortController()
  const askedHosts = createAskedHosts(() => clock.now())
  /** Without a gate nobody may go anywhere. */
  let questions: DeskQuestions = { mayLeave: () => Promise.resolve(false), allowPort: () => false }
  /** The change of hands each session saw last at a desk. */
  const seen = new Map<DeskId, Map<string, number>>()

  const lines = createBrowserLines({
    ...{ clock, waits: deps.waits },
    ...(deps.connect ? { connect: deps.connect } : {}),
    isApp: (id) => apps?.isFor(id) ?? false,
    onLeave: (id, from, to) =>
      apps?.isFor(id) ? Promise.resolve(apps.siteOf(id) === to) : questions.mayLeave(id, from, to),
    onRequest: (id, site) => askedHosts.note(id, site),
  })
  const running = (id: DeskId): boolean => keeper.pathsOf(id) !== null
  const lease = createScoreLease({
    ...{ clock, running },
    used: (id) => keeper.used(id),
    letGo: (id) => lines.letGo(id),
    // At once: the page goes on loading, and what it asks for is let out only when Score hears of it.
    given: (id) => void lease.act(id, closing.signal, () => Promise.resolve(lineOf(id))).catch(() => undefined), // prettier-ignore
  })
  const out = deps.proxy({
    // What a person looks at is theirs to choose; Score has no line to the page meanwhile.
    asked: (id, site) => lease.driving(id) || askedHosts.asked(id, site),
    allowPort: (id, site) => questions.allowPort(id, site),
    apps,
  })
  const keeper: DeskKeeper = deps.keeper({
    inUse: (id) => lease.inUse(id),
    proxy: {
      listen: (id, socket) => out.listen(id, socket),
      // Told by the desks whenever one has gone off, however it did.
      async close(id) {
        askedHosts.forget(id)
        lines.drop(id)
        seen.delete(id)
        await out.close(id)
      },
    },
  })
  const turns = createSharedTurns({
    clock,
    running: (runId) =>
      db.sqlite
        .prepare(
          "SELECT 1 FROM runs WHERE id = ? AND status IN ('queued', 'running', 'waiting_for_approval')",
        )
        .get(runId) !== undefined,
    nameOf: deps.nameOf,
  })
  const screens = createDeskScreens({
    ...{ ...deps.viewer, desks: keeper, lease, db },
    pageOf: (id) => lines.known(id)?.state() ?? null,
    sharedAgent() {
      const user = turns.user()
      return user && { id: user.agentId, name: deps.nameOf(user.agentId) }
    },
  })

  /** Only inside `lease.act`. */
  function lineOf(id: DeskId) {
    const paths = keeper.pathsOf(id)
    if (!paths) throw new DeskError(WENT_OFF)
    return lines.of(id, paths.control)
  }
  function personWas(id: DeskId, { agentId, sessionId }: DeskUser, epoch: number): boolean {
    let desk = seen.get(id)
    if (!desk) seen.set(id, (desk = new Map()))
    const who = JSON.stringify([agentId, sessionId])
    const before = desk.get(who)
    desk.set(who, epoch)
    return before !== undefined && before !== epoch
  }

  const partOf = (unready: DeskPart['unready']): DeskPart => ({
    unready,
    async open(id, user, signal) {
      if (id === SHARED_DESK) await turns.take(user, signal)
      return keeper.open(id, signal)
    },
    running: (id) => (running(id) ? lines.known(id) : null),
    async act<T>(
      id: DeskId,
      user: DeskUser,
      signal: AbortSignal,
      work: (step: DeskStep) => Promise<T>,
    ) {
      if (lease.driving(id)) return null
      return lease.act(id, signal, async (turn) => {
        const taken = () => turn.signal.aborted && !signal.aborted
        const browser = lineOf(id)
        const step = { browser, signal: turn.signal, personWas: personWas(id, user, turn.epoch) }
        try {
          const answer = await work(step)
          return taken() ? { whole: false as const } : { whole: true as const, answer }
        } catch (error) {
          if (taken()) return { whole: false as const }
          throw error
        }
      })
    },
    waitForAgent: (id, signal) => lease.waitForAgent(id, signal),
    personDrives: (id) => lease.driving(id),
    async done(id, signal) {
      if (lease.driving(id) || !running(id)) return
      await lease.act(id, signal, () => keeper.stop(id))
    },
    async stop(id) {
      await keeper.stop(id)
      // Turned on again it starts afresh, whatever it did before.
      keeper.tryAgain(id)
    },
    state: (id) => keeper.state(id),
    cleanUp: () => keeper.cleanUp(),
    runEnded: (runId) => turns.end(runId),
  })

  return {
    ...{ screens, keeper, appPart: partOf },
    part(asked, unready) {
      questions = asked
      return partOf(unready)
    },
    agentGone: (agentId) => turns.agentGone(agentId),
    async close() {
      closing.abort()
      // One that fails must not keep the others open.
      await screens.close().catch(onError)
      // What isn't known to be gone keeps its row, and the next start ends it.
      await inTime(clock, keeper.close().catch(onError), CLOSE_MS)
      lines.close()
    },
  }
}
