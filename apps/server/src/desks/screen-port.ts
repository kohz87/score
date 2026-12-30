import type { ScoreDb } from '../db/index.ts'
import type { ServerPort } from '../engines/port.ts'
import type { DeskKeeper } from './desks.ts'
import type { ScoreLease } from './score-lease.ts'
import { createPagesShown } from './page-shown.ts'
import { BotTakeovers } from './takeover.ts'
import type { PageState } from './browser/types.ts'
import { DeskError, SHARED_DESK, type DeskId } from './types.ts'
import { BotScreens } from './view/screens.ts'
import type { BotScreenOptions } from './view/types.ts'

/** The seven calls a page makes about a screen. For an agent of Score's its desk answers them, for a Hermes agent its desktop. */
export type ScreenPort = Required<
  Pick<
    ServerPort,
    | 'botScreenStatus'
    | 'botScreenFrame'
    | 'botScreenHeld'
    | 'botScreenTake'
    | 'botScreenInput'
    | 'botScreenHeartbeat'
    | 'botScreenHandBack'
  >
>

const FULL = 'Three screens are already on. Turn one off, then open the shared browser again.'
const OPEN_MS = 30_000

export interface DeskScreens extends ScreenPort {
  /** Take-overs end, and nothing of a screen stays in memory. Before the desks are stopped. */
  close(): Promise<void>
}

export function createDeskScreens(
  deps: {
    desks: Pick<DeskKeeper, 'state' | 'open' | 'pathsOf'> &
      Partial<Pick<DeskKeeper, 'tryAgain' | 'whyNot'>>
    lease: ScoreLease
    db: ScoreDb
    /** What the browser of a desk said last, or null without a line to it. */
    pageOf?(this: void, id: DeskId): PageState | null
    /** The agent whose turn has the shared browser. */
    sharedAgent?(this: void): { id: string; name: string } | null
  } & Pick<BotScreenOptions, 'connect' | 'clock' | 'uid'>,
): DeskScreens {
  const { desks, lease, db, pageOf, sharedAgent, ...viewer } = deps
  const shown = createPagesShown(viewer.clock ?? Date.now)
  const screens = new BotScreens({
    ...viewer,
    source: {
      place(id) {
        const paths = desks.pathsOf(id)
        if (paths)
          return Promise.resolve({
            ...{ folder: paths.folder, socket: paths.rfb },
            ...(paths.kind === 'desktop' ? { held: true as const } : {}),
          })
        const { state, reason } = desks.state(id)
        const why = state === 'unavailable' ? desks.whyNot?.(id) : null
        return Promise.resolve({
          state: state === 'unavailable' ? 'unavailable' : 'off',
          ...(state === 'starting' ? { starting: true as const } : {}),
          ...(reason === null ? {} : { reason }),
          ...(why ? { why } : {}),
        })
      },
      still: (id, { socket }) => desks.pathsOf(id)?.rfb === socket,
      lease: (id) => Promise.resolve(lease.lease(id)),
    },
    onLost: (id, control) => takeovers.lost(id, control),
  })
  const takeovers = new BotTakeovers({
    ...{ screens, keeper: lease, db },
    ...(viewer.clock ? { clock: viewer.clock } : {}),
  })
  // What an earlier start left: nobody holds those screens any more, so their rows end now.
  void takeovers.tick()

  /** "Open": the shared browser is also there without any agent. The sentence why it isn't on, or null. */
  async function openShared(): Promise<string | null> {
    const abort = new AbortController()
    // A person who presses the button has seen that it crashed.
    desks.tryAgain?.(SHARED_DESK)
    const opening = desks.open(SHARED_DESK, abort.signal)
    const { state, reason } = desks.state(SHARED_DESK)
    // A person who pressed a button doesn't stand in the line behind the agents.
    if (state === 'starting' && reason !== null) abort.abort()
    const timer = setTimeout(() => abort.abort(), OPEN_MS)
    try {
      await opening
      return null
    } catch (error) {
      if (state === 'starting' && reason !== null) return FULL
      return error instanceof DeskError ? error.message : 'The shared browser couldn’t be started.'
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async botScreenStatus(id, owner) {
      const status = await screens.status(id, owner)
      const agent = id === SHARED_DESK ? sharedAgent?.() : null
      // While a person drives there is no line to the page, so nobody can say where they are.
      const page = status.state === 'running' && !status.control ? pageOf?.(id) : null
      const address = page ? shown.address(id, status.frameSeq ?? 0, page) : null
      return { ...status, ...(address ? { address } : {}), ...(agent ? { agent } : {}) }
    },
    botScreenFrame: (id, owner, size) => screens.frame(id, owner, size),
    botScreenHeld: (id) => screens.held(id),
    async botScreenTake(id, owner) {
      if (id === SHARED_DESK) {
        const message = await openShared()
        if (message !== null) return { ok: false, code: 'unavailable', message }
      }
      const result = await takeovers.take(id, owner)
      if (!result.ok) return result
      const { takeoverId, since, lastInput, expiresAt } = result.control
      return { ok: true, takeoverId, since, lastInput, expiresAt }
    },
    botScreenInput: (id, owner, takeoverId, events) => screens.input(id, owner, takeoverId, events),
    botScreenHeartbeat: (id, owner, takeoverId) => takeovers.heartbeat(id, owner, takeoverId),
    botScreenHandBack: (id, owner, takeoverId) => takeovers.handBack(id, owner, takeoverId),
    async close() {
      await takeovers.close()
      screens.close()
    },
  }
}
