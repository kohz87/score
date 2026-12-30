import type { Duplex } from 'node:stream'
import type { ScoreDb } from '../db/index.ts'
import type {
  DeskPart,
  DeskQuestions,
  DeskStep,
  DeskUser,
  OnDesk,
} from '../runtimes/score/browser-desks.ts'
import { inTime } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import type { AppWays } from './app-ways.ts'
import { createBrowserLines } from './browser-lines.ts'
import type { BrowserWaits } from './browser/types.ts'
import type { DeskKeeper, DesksDeps } from './desks.ts'
import { createDesktopLines } from './desktop/desktop-lines.ts'
import type { LineLimits } from './desktop/driver-line.ts'
import { DESKTOP_LIMITS, DesktopError } from './desktop/types.ts'
import { createAskedHosts } from './proxy/asked-hosts.ts'
import type { DeskProxyDeps } from './proxy/desk-proxy.ts'
import { createScoreLease, type Turn } from './score-lease.ts'
import { createDeskScreens, type DeskScreens } from './screen-port.ts'
import { createSharedTurns } from './shared-turns.ts'
import { DeskError, SHARED_DESK, type DeskId, type ScreenKind } from './types.ts'
import type { BotScreenOptions } from './view/types.ts'

// Joins the parts of a desk: the box, the way out of it, Score's line to its browser, who drives it, and what a page shows
// of it. Live mode and fake mode differ in what is handed in here, and in nothing else.

type Since = Pick<DeskStep, 'personWas' | 'told'>

const CLOSE_MS = 10_000
const WENT_OFF = 'The screen went off. Open the page again.'
const DESKTOP_OFF = 'The desktop went off. Look at it again.'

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
  desktopLimits?: LineLimits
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
  /** The change of hands each session saw last at a desk, and the one that it was told of. */
  const seen = new Map<DeskId, Map<string, { saw: number; told: number | null }>>()

  const lines = createBrowserLines({
    ...{ clock, waits: deps.waits },
    ...(deps.connect ? { connect: deps.connect } : {}),
    isApp: (id) => apps?.isFor(id) ?? false,
    onLeave: (id, from, to) =>
      apps?.isFor(id) ? Promise.resolve(apps.siteOf(id) === to) : questions.mayLeave(id, from, to),
    onRequest: (id, site) => askedHosts.note(id, site),
  })
  const desktops = createDesktopLines({
    ...{ connect: deps.connect, limits: deps.desktopLimits },
    // It would still say that it runs. A program in there may have taken the line, so nothing in there is kept.
    onLost: (id, why) => void keeper.lost(id, why).catch(onError),
  })
  const running = (id: DeskId): boolean => keeper.pathsOf(id) !== null
  const isDesktop = (id: DeskId): boolean => keeper.pathsOf(id)?.kind === 'desktop'
  const lease = createScoreLease({
    ...{ clock, running },
    why: (id) => keeper.endedBecause(id),
    // The start of a program without a window. The driver hears nothing before it is over.
    longestMs: (id) => (isDesktop(id) ? (deps.desktopLimits ?? DESKTOP_LIMITS).launchMs : 0),
    used: (id) => keeper.used(id),
    letGo: (id) => (isDesktop(id) ? desktops : lines).letGo(id),
    // At once: the page goes on loading, and what it asks for is let out only when Score hears of it.
    given(id) {
      if (isDesktop(id)) return
      lease.act(id, closing.signal, () => Promise.resolve(lineOf(id))).catch(() => undefined)
    },
  })
  const out = deps.proxy({
    // What a person looks at is theirs to choose; Score has no line to the page meanwhile.
    // A desktop has no way to the web at all: `DeskProxy.listen` sees to that, also when it is just going off.
    asked: (id, site) => !isDesktop(id) && (lease.driving(id) || askedHosts.asked(id, site)),
    allowPort: (id, site) => questions.allowPort(id, site),
    apps,
  })
  const keeper: DeskKeeper = deps.keeper({
    inUse: (id) => lease.inUse(id),
    proxy: {
      listen: (id, socket, kind) => out.listen(id, socket, kind),
      // Told by the desks whenever one has gone off, however it did.
      async close(id) {
        askedHosts.forget(id)
        lines.drop(id)
        desktops.drop(id)
        seen.delete(id)
        // Whoever waits for a person who had it hears at once that nobody has it any more.
        lease.lease(id)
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

  /** Another kind runs when the setting was changed a moment ago: that desk just goes off. */
  function controlOf(id: DeskId, kind: ScreenKind): string {
    const paths = keeper.pathsOf(id)
    if (!paths || (paths.kind ?? 'browser') !== kind)
      throw new DeskError(kind === 'browser' ? WENT_OFF : DESKTOP_OFF)
    return paths.control
  }
  /** Only inside `lease.act`. */
  const lineOf = (id: DeskId) => lines.of(id, controlOf(id, 'browser'))
  function sessionsAt(id: DeskId) {
    let desk = seen.get(id)
    if (!desk) seen.set(id, (desk = new Map()))
    return desk
  }
  const sessionOf = ({ agentId, sessionId }: DeskUser) => JSON.stringify([agentId, sessionId])
  function since(id: DeskId, user: DeskUser, epoch: number): Since {
    const before = sessionsAt(id).get(sessionOf(user))
    sessionsAt(id).set(sessionOf(user), { saw: epoch, told: null })
    const personWas = before !== undefined && before.saw !== epoch
    return { personWas, told: personWas && before.told === epoch }
  }
  function told(id: DeskId, user: DeskUser): void {
    const { viewerId, epoch } = lease.lease(id)
    // Up to the end of the take-over that goes on: getting the desk is one change of hands, giving it back another.
    const upTo = epoch + (viewerId !== null ? 1 : lease.driving(id) ? 2 : 0)
    const saw = sessionsAt(id).get(sessionOf(user))?.saw ?? upTo
    sessionsAt(id).set(sessionOf(user), { saw, told: upTo })
  }

  async function hold<T>(
    id: DeskId,
    user: DeskUser,
    signal: AbortSignal,
    work: (turn: Turn, since: Since) => Promise<T>,
  ): Promise<{ whole: true; answer: T } | { whole: false } | null> {
    if (lease.driving(id)) return null
    return lease.act(id, signal, async (turn) => {
      const taken = () => turn.signal.aborted && !signal.aborted
      try {
        const answer = await work(turn, since(id, user, turn.epoch))
        return taken() ? { whole: false } : { whole: true, answer }
      } catch (error) {
        if (taken()) return { whole: false }
        throw error
      }
    })
  }

  const partOf = (unready: DeskPart['unready']): DeskPart => ({
    unready,
    async open(id, user, signal) {
      if (id === SHARED_DESK) await turns.take(user, signal)
      return keeper.open(id, signal)
    },
    running: (id) => (running(id) ? lines.known(id) : null),
    act: <T>(id: DeskId, user: DeskUser, signal: AbortSignal, work: (step: DeskStep) => Promise<T>) =>
      hold(id, user, signal, (turn, since) => work({ browser: lineOf(id), signal: turn.signal, ...since })), // prettier-ignore
    operate: <T>(
      id: DeskId,
      user: DeskUser,
      signal: AbortSignal,
      work: (step: OnDesk) => Promise<T>,
    ) =>
      hold(id, user, signal, (turn, since) => {
        const desktop = desktops.of(id, controlOf(id, 'desktop'))
        const step = {
          desktop,
          signal: turn.signal,
          personWaits: () => lease.driving(id),
          ...since,
        }
        return work(step).catch(async (error: unknown) => {
          const gone = error instanceof DesktopError && error.why === 'gone'
          const why = gone ? await keeper.endedBecause(id) : null
          throw why === null ? error : new DesktopError('gone', why)
        })
      }),
    waitForAgent: (id, signal) => lease.waitForAgent(id, signal),
    personDrives: (id) => lease.driving(id),
    told,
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
      desktops.close()
    },
  }
}
