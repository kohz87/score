import type { DatabaseSync } from 'node:sqlite'
import type { Browser, PageReading } from '../../desks/browser/types.ts'
import { targetOf } from '../../desks/browser/page-text.ts'
import type { Desktop, DesktopStep } from '../../desks/desktop/types.ts'
import { SHARED_DESK, type DeskId, type DeskState } from '../../desks/types.ts'
import type { ScoreDb } from '../../db/index.ts'
import type { BrowserSource } from './gate-facts.ts'
import { judge, type Sources } from './gate-ledger.ts'
import { coversSite } from './tools/host-key.ts'
import type { BrowserNow, SeenElement } from './tools/types.ts'

// Which session uses which browser, what it read there last, and what it opened with a permission. All of it is in memory:
// after a restart every page has to be opened and read again.

/** Who acts on a desk. */
export interface DeskUser {
  agentId: string
  sessionId: string
  runId: string
}

/** One action of an agent on a desk. */
export interface DeskStep {
  browser: Browser
  /** Ends with the caller's signal, and when a person has waited long enough. Do nothing on the desk after it. */
  signal: AbortSignal
  /** A person had this desk since the session's last action there. */
  personWas: boolean
  /** It heard of that already (`DeskPart.told`), and nobody had the desk again since. */
  told: boolean
}

/** One action of an agent on its Linux desktop. */
export interface OnDesk extends DesktopStep, Pick<DeskStep, 'personWas' | 'told'> {
  desktop: Desktop
}

/** The desks of this computer as the tools need them. `desks/desk-part.ts` makes it, from the desks, the browser client and the lease. */
export interface DeskPart {
  /** Why no browser can be used here now, or not the shared one, or no Linux desktop, as a sentence; null: one can. */
  unready(desk?: BrowserNow['desk'] | 'desktop'): string | null
  /** Starts the desk when it is off, and may wait for its turn. Throws `DeskError`. */
  open(desk: DeskId, user: DeskUser, signal: AbortSignal): Promise<unknown>
  /** The browser of a desk that runs, or null. Starts nothing. */
  running(desk: DeskId): Browser | null
  /**
   * The only way to an agent's browser; null while a person drives. Not `whole`: a person took the desk before the action was
   * done, since they don't wait for a slow page for ever. What it saw then is nobody's.
   */
  act<T>(
    desk: DeskId,
    user: DeskUser,
    signal: AbortSignal,
    work: (step: DeskStep) => Promise<T>,
  ): Promise<{ whole: true; answer: T } | { whole: false } | null>
  /** The same for a Linux desktop, and the only way to one. */
  operate<T>(
    desk: DeskId,
    user: DeskUser,
    signal: AbortSignal,
    work: (step: OnDesk) => Promise<T>,
  ): Promise<{ whole: true; answer: T } | { whole: false } | null>
  /** Resolves when no person drives the desk any more. */
  waitForAgent(desk: DeskId, signal: AbortSignal): Promise<void>
  /** Whether a person drives it now. */
  personDrives(desk: DeskId): boolean
  /** The session hears now, without a step of its own, that a person had the desk or takes it: that is said once. */
  told(desk: DeskId, user: DeskUser): void
  /** The agent is done with its own desk: it goes off, but never while a person drives. */
  done(desk: DeskId, signal: AbortSignal): Promise<unknown>
  /** Now, whoever uses it. */
  stop(desk: DeskId): Promise<unknown>
  /** What it is, for a person. */
  state?(desk: DeskId): { state: DeskState; reason: string | null }
  /** A person looks at whether it works here: an answer that is old and a "no" is asked for again. */
  look?(): Promise<void>
  /** Ends what an earlier server left, before anything starts. */
  cleanUp?(): Promise<void>
  /** The turn is over: the shared browser is free for another agent. */
  runEnded?(runId: string): void
}
/** What the browser client and the proxy of a desk ask. */
export interface DeskQuestions {
  /** `BrowserDeps.onLeave`. */
  mayLeave(desk: DeskId, from: string, to: string): Promise<boolean>
  /** `DeskProxyDeps.allowPort`. */
  allowPort(desk: DeskId, site: string): boolean
}

export interface BrowserDesks extends BrowserSource, DeskQuestions {
  /** The session is about to act on this desk. */
  begins(user: DeskUser, desk: BrowserNow['desk']): void
  /** It opens this site, with a permission. */
  opens(user: DeskUser, desk: BrowserNow['desk'], site: string): void
  read(user: DeskUser, desk: BrowserNow['desk'], reading: PageReading): void
  /** A person used the desk: what was read there doesn't count any more. */
  personUsed(desk: DeskId): void
  /** Whether the session may see what the shared browser shows. Its own it always may. */
  maySee(user: DeskUser, desk: BrowserNow['desk'], site: string | null): boolean
  /** The session is done with its browser. */
  closes(user: DeskUser, desk: BrowserNow['desk']): void
  /** Everything of this agent, when it lost its screen. */
  forget(agentId: string): void
}

type Who = Pick<DeskUser, 'agentId' | 'sessionId'>
const keyOf = ({ agentId, sessionId }: Who): string => JSON.stringify([agentId, sessionId])
export const deskIdOf = ({ agentId }: Pick<Who, 'agentId'>, desk: BrowserNow['desk']): DeskId =>
  desk === 'shared' ? SHARED_DESK : agentId

interface DeskMemory {
  /** The session that used it last: what a page wants is judged by its rights. */
  user: DeskUser | null
  /** The session that opened a page there last, and the sites it has opened since. Another one that opens a page ends it. */
  opened: { by: string; sites: Set<string> }
  reading: { by: string; browser: Browser | null; elements: Map<string, SeenElement> } | null
}

export interface BrowserDeskDeps extends Pick<Sources, 'placeOf' | 'ownRight'> {
  db: ScoreDb
  part: Pick<DeskPart, 'unready' | 'running' | 'personDrives'>
}

export function createBrowserDesks(deps: BrowserDeskDeps): BrowserDesks {
  const { db, part } = deps
  const desks = new Map<DeskId, DeskMemory>()
  /** Which browser each session uses. Its own one unless it opened a page in the shared one. */
  const uses = new Map<string, BrowserNow['desk']>()
  const at = (id: DeskId): DeskMemory => {
    let desk = desks.get(id)
    if (!desk)
      desks.set(id, (desk = { user: null, opened: { by: '', sites: new Set() }, reading: null }))
    return desk
  }
  const hasOpened = (who: Who, desk: BrowserNow['desk'], site: string | null): boolean => {
    const { by, sites } = at(deskIdOf(who, desk)).opened
    return (
      site !== null && by === keyOf(who) && [...sites].some((opened) => coversSite(opened, site))
    )
  }

  const source: BrowserSource = {
    unready: (desk) => part.unready(desk),
    now(who, wanted) {
      const desk = wanted ?? uses.get(keyOf(who)) ?? 'own'
      const id = deskIdOf(who, desk)
      const browser = part.running(id)
      const site = browser?.state().site ?? null
      return {
        ...{ desk, site, opened: hasOpened(who, desk, site) },
        element(ref) {
          const { reading } = at(id)
          // A browser that was started again counts its elements from one.
          if (reading?.by !== keyOf(who) || reading.browser !== browser) return null
          return reading.elements.get(ref) ?? null
        },
      }
    },
  }

  const opens: BrowserDesks['opens'] = (user, desk, site) => {
    const memory = at(deskIdOf(user, desk))
    if (memory.opened.by !== keyOf(user)) memory.opened = { by: keyOf(user), sites: new Set() }
    memory.opened.sites.add(site)
  }

  /** The same table as for a call: what may be opened may be gone to. Asked of the database at this moment. */
  const mayOpen = (
    sqlite: DatabaseSync,
    user: DeskUser,
    desk: BrowserNow['desk'],
    site: string,
  ) => {
    const home = deps.placeOf(sqlite, user.agentId)
    if (!home) return false
    const job = sqlite
      .prepare('SELECT job_id FROM score_sessions WHERE agent_id = ? AND session_id = ?')
      .get(user.agentId, user.sessionId)
    const { decision } = judge(
      sqlite,
      {
        ...{ requestId: '', runId: user.runId, step: 0, call: 0 },
        ...{ agentId: user.agentId, sessionId: user.sessionId, jobId: String(job?.['job_id']) },
        checked: { tool: 'browser', desk, action: { do: 'open', url: `${site}/` }, site },
        place: { ...home, sandbox: desk === 'own' ? 'desk' : 'shared-desk' },
      },
      { placeOf: deps.placeOf, ownRight: deps.ownRight, browser: source },
    )
    return decision.do === 'run'
  }

  return {
    ...source,
    begins(user, desk) {
      at(deskIdOf(user, desk)).user = user
      uses.set(keyOf(user), desk)
    },
    opens,
    read(user, desk, { state, elements }) {
      const id = deskIdOf(user, desk)
      const { site } = state
      const seen = elements.map((element): [string, SeenElement] => [
        element.ref,
        {
          site: site ?? '',
          target: targetOf(element),
          password: element.kind === 'password',
          holds: element.kind === 'password' ? element.filled === true : Boolean(element.value),
        },
      ])
      at(id).reading = {
        ...{ by: keyOf(user), browser: part.running(id) },
        elements: new Map(site === null ? [] : seen),
      }
    },
    personUsed(id) {
      at(id).reading = null
      part.running(id)?.forget()
    },
    maySee: (user, desk, site) => desk === 'own' || site === null || hasOpened(user, desk, site),
    closes(user, desk) {
      const memory = at(deskIdOf(user, desk))
      if (memory.reading?.by === keyOf(user)) memory.reading = null
      if (memory.opened.by === keyOf(user)) memory.opened = { by: '', sites: new Set() }
      uses.delete(keyOf(user))
    },
    forget(agentId) {
      desks.delete(agentId)
      for (const key of uses.keys())
        if ((JSON.parse(key) as string[])[0] === agentId) uses.delete(key)
      const shared = desks.get(SHARED_DESK)
      if (shared?.user?.agentId === agentId) desks.delete(SHARED_DESK)
    },
    mayLeave(id, _from, to) {
      // A person may go where they like. What they leave there is judged when the agent looks.
      if (part.personDrives(id)) return Promise.resolve(true)
      const { user } = at(id)
      const desk = id === SHARED_DESK ? 'shared' : 'own'
      if (!user || !db.read((sqlite) => mayOpen(sqlite, user, desk, to)))
        return Promise.resolve(false)
      opens(user, desk, to)
      return Promise.resolve(true)
    },
    allowPort: (id, site) => {
      const { sites } = at(id).opened
      return sites.has(site)
    },
  }
}
