import { lstat } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, resolve } from 'node:path'
import type { BotInputEvent } from '@score/contract'
import {
  CONTROL_IDLE_MS,
  type BotControl,
  type BotScreenFrame,
  type BotScreenOptions,
  type BotScreenStatus,
  type LeaseView,
  type ScreenPlace,
  UNREADABLE_LEASE,
} from './types.ts'
import { RfbSession, keyEvent, pointerEvent } from './rfb-session.ts'
import { encodePng } from './png.ts'

const IDLE_CLOSE_MS = 15_000

interface Entry {
  session: RfbSession
  /** Where this connection goes; a screen that moved gets a new one. */
  socket: string
  lastUsed: number
  png: BotScreenFrame | null
}

const ours = (lease: LeaseView, control: BotControl) =>
  lease.holder === 'human' && lease.viewerId === control.viewerId && lease.epoch === control.epoch

/**
 * One shared session per agent, opened on demand and closed after 15 s without a viewer. The lease is read before
 * every status and frame; while a human holds the screen nothing is served and the framebuffer is dropped.
 */
export class BotScreens {
  private sessions = new Map<string, Entry>()
  private controls = new Map<string, BotControl>()
  private sweeper: NodeJS.Timeout | null = null
  constructor(private readonly options: BotScreenOptions) {}

  /** The takeover Score holds on this agent's screen, if any. */
  control(agentId: string): BotControl | undefined {
    return this.controls.get(agentId)
  }
  /** The lease now names this takeover: frames and input go to its owner only. */
  setControl(agentId: string, control: BotControl) {
    this.controls.set(agentId, control)
  }
  /** The takeover ended: nothing it saw stays in memory (the framebuffer may hold what the person typed). */
  clearControl(agentId: string) {
    const control = this.controls.get(agentId)
    if (!control) return
    this.controls.delete(agentId)
    // Ending on Score's side (hand back, idle, limit, page gone): the lease is still Score's, so let go of anything the
    // person held down (a page that closed mid-keypress never sends its key-up), then forget the screen.
    const held = control.held
    const session = this.sessions.get(agentId)?.session
    if (held && session && (held.keys.size || held.buttons))
      session.sendInput([
        ...[...held.keys].map((keysym) => keyEvent(false, keysym)),
        ...(held.buttons ? [pointerEvent(0, held.x, held.y)] : []),
      ])
    this.drop(agentId)
  }

  /** `viewer` is the asking browser session; only a takeover's owner sees the screen while Score holds it. */
  async status(agentId: string, viewer?: string): Promise<BotScreenStatus> {
    return (await this.inspect(agentId, viewer)).status
  }

  /** The current frame as PNG, or the status explaining why there is none. */
  async frame(agentId: string, viewer?: string): Promise<BotScreenFrame | BotScreenStatus> {
    const { status, lease, entry } = await this.inspect(agentId, viewer)
    if (status.state !== 'running' || !lease || !entry) return status
    // Swept or dropped between the status read and here.
    if (entry.session.closed) return { state: 'off' }
    const { session } = entry
    if (entry.png?.seq !== session.seq)
      entry.png = {
        seq: session.seq,
        png: encodePng(session.width, session.height, session.pixels()),
      }
    // Read again after the grab: a takeover racing the read may already show a person's session, so the frame is
    // dropped rather than served.
    const { lease: after } = await this.settled(agentId)
    if (
      after.holder !== lease.holder ||
      after.epoch !== lease.epoch ||
      after.viewerId !== lease.viewerId
    )
      return { state: 'human' }
    // Another caller found the screen somewhere else meanwhile: this picture is of the old one.
    if (this.sessions.get(agentId) !== entry) return { state: 'off' }
    return entry.png
  }

  /**
   * Sends one batch of input for a takeover. Checked first: the takeover is this owner's, and the lease still names
   * it. Anything else ends the takeover and sends nothing.
   */
  async input(
    agentId: string,
    viewer: string,
    takeoverId: string,
    events: readonly BotInputEvent[],
  ): Promise<'sent' | 'lost'> {
    const control = this.controls.get(agentId)
    if (!control || control.takeoverId !== takeoverId || control.owner !== viewer) return 'lost'
    // Past the idle window or the hard limit it is over, even if the 5-s sweep hasn't ended it yet.
    const at = this.now()
    if (at - control.lastInput > CONTROL_IDLE_MS || at >= control.expiresAt) return 'lost'
    const { status, entry } = await this.inspect(agentId, viewer)
    if (status.state !== 'running' || status.control?.takeoverId !== takeoverId || !entry)
      return 'lost'
    const { width, height } = entry.session
    const bytes = events.map((event) =>
      event.k === 'key'
        ? keyEvent(event.down, event.keysym)
        : pointerEvent(
            event.buttons,
            Math.min(event.x, Math.max(0, width - 1)),
            Math.min(event.y, Math.max(0, height - 1)),
          ),
    )
    if (!entry.session.sendInput(bytes)) return 'lost'
    const held = (control.held ??= { keys: new Set(), buttons: 0, x: 0, y: 0 })
    for (const event of events)
      if (event.k === 'key') {
        if (event.down) held.keys.add(event.keysym)
        else held.keys.delete(event.keysym)
      } else {
        held.buttons = event.buttons
        held.x = Math.min(event.x, Math.max(0, width - 1))
        held.y = Math.min(event.y, Math.max(0, height - 1))
      }
    control.lastInput = this.now()
    entry.lastUsed = this.now()
    entry.session.demand()
    return 'sent'
  }

  close() {
    for (const id of [...this.sessions.keys()]) this.drop(id)
    this.controls.clear()
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
  }

  private async inspect(
    agentId: string,
    viewer: string | undefined,
  ): Promise<{ status: BotScreenStatus; lease?: LeaseView; entry?: Entry }> {
    const place = await this.options.source.place(agentId)
    if ('state' in place) {
      this.drop(agentId)
      return { status: place }
    }
    const dirInfo = await lstat(place.folder).catch(() => null)
    const info = dirInfo ? await lstat(place.socket).catch(() => null) : null
    if (!dirInfo || !info) {
      this.drop(agentId)
      return { status: { state: 'off' } }
    }
    const uid = this.options.uid ?? process.getuid?.()
    const owned = (stats: { uid: number }) => uid === undefined || stats.uid === uid
    if (
      // The folder's checks say something about the socket only when it lies in that folder.
      resolve(dirname(place.socket)) !== resolve(place.folder) ||
      !dirInfo.isDirectory() ||
      !owned(dirInfo) ||
      !info.isSocket() ||
      info.isSymbolicLink() ||
      !owned(info)
    ) {
      this.drop(agentId)
      return {
        status: { state: 'unavailable', reason: 'The screen’s socket isn’t one Score can trust.' },
      }
    }
    const { lease, control } = await this.settled(agentId)
    if (lease.holder === 'human' && (!control || control.owner !== viewer))
      return { status: { state: 'human' } }
    const entry = await this.open(agentId, place)
    if (!entry) return { status: { state: 'off' } }
    entry.lastUsed = this.now()
    entry.session.demand()
    return {
      lease,
      entry,
      status: {
        state: 'running',
        width: entry.session.width,
        height: entry.session.height,
        frameSeq: entry.session.seq,
        ...(control
          ? {
              control: {
                takeoverId: control.takeoverId,
                since: new Date(control.since).toISOString(),
                idleExpiresAt: new Date(control.lastInput + CONTROL_IDLE_MS).toISOString(),
                expiresAt: new Date(control.expiresAt).toISOString(),
              },
            }
          : {}),
      },
    }
  }

  /**
   * Squares Score's view with the lease just read: a takeover the lease no longer names is over (and reported); while a
   * human that isn't Score holds the screen, nothing of it stays in memory. Returns the takeover still held.
   */
  private settle(agentId: string, lease: LeaseView): BotControl | undefined {
    const control = this.controls.get(agentId)
    if (control && !ours(lease, control)) {
      this.controls.delete(agentId)
      this.drop(agentId)
      this.options.onLost?.(agentId, control)
      return undefined
    }
    if (lease.holder === 'human' && !control) this.drop(agentId)
    return control
  }

  /**
   * The lease and the takeover that fit together. One read before a takeover began says nothing about it: it is read again,
   * or the person would lose a screen that stays locked in their name (R6-9g).
   */
  private async settled(agentId: string): Promise<{ lease: LeaseView; control?: BotControl }> {
    for (;;) {
      const before = this.controls.get(agentId)
      const lease = await this.lease(agentId)
      if (this.controls.get(agentId) !== before) continue
      const control = this.settle(agentId, lease)
      return { lease, ...(control && { control }) }
    }
  }

  /** A lease that can't be read counts as held by a person, whatever source it comes from. */
  private async lease(agentId: string): Promise<LeaseView> {
    try {
      return await this.options.source.lease(agentId)
    } catch {
      return UNREADABLE_LEASE
    }
  }
  private now() {
    return (this.options.clock ?? Date.now)()
  }
  private drop(agentId: string) {
    const entry = this.sessions.get(agentId)
    if (!entry) return
    entry.session.close()
    this.sessions.delete(agentId)
  }
  private async open(agentId: string, place: ScreenPlace): Promise<Entry | null> {
    const { socket: path } = place
    let entry = this.sessions.get(agentId)
    if (entry && (entry.session.closed || entry.socket !== path)) {
      this.drop(agentId)
      entry = undefined
    }
    if (!entry) {
      if (this.options.source.still?.(agentId, place) === false) return null
      const socket = (this.options.connect ?? ((to) => connect(to)))(path)
      entry = {
        session: new RfbSession(socket, this.options.clock),
        socket: path,
        lastUsed: this.now(),
        png: null,
      }
      this.sessions.set(agentId, entry)
      this.sweep()
    }
    // Every caller (not only the one that connected) waits for the first full frame: a session still connecting has
    // no size and no pixels yet.
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), 5000)
    })
    const ready = await Promise.race([entry.session.ready(), timeout])
    clearTimeout(timer)
    if (!ready || entry.session.seq === 0) {
      if (this.sessions.get(agentId) === entry) this.drop(agentId)
      return null
    }
    return entry
  }
  private sweep() {
    if (this.sweeper) return
    this.sweeper = setInterval(() => {
      for (const [id, entry] of this.sessions)
        if (entry.session.closed || this.now() - entry.lastUsed > IDLE_CLOSE_MS) this.drop(id)
      if (this.sessions.size === 0 && this.sweeper) {
        clearInterval(this.sweeper)
        this.sweeper = null
      }
    }, 5000)
    this.sweeper.unref()
  }
}
