import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { duplexPair } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createScoreLease, type ScoreLease } from '../../src/desks/score-lease.ts'
import { BotTakeovers, type LeaseKeeper } from '../../src/desks/takeover.ts'
import type { DeskPaths } from '../../src/desks/types.ts'
import { BotScreens } from '../../src/desks/view/screens.ts'
import type { LeaseView } from '../../src/desks/view/types.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import type { CommandRequest, RewindOutcome } from '../../src/hermes/bridge/rewind-broker.ts'
import { readLease } from '../../src/hermes/live/bot-screen-lease.ts'
import { hermesLeaseKeeper } from '../../src/hermes/live/hermes-lease.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { migrate } from '../../src/db/index.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import { screenOf } from './view/rfb-stream.ts'

// A made-up screen under the real viewer and the real take-over, with either keeper of the lease.

export interface InputSeen {
  /** `KeyEvent` and `PointerEvent` messages, as they were written. */
  bytes: Buffer
  /** Who drove when they were. */
  lease: LeaseView
}

/** The other end of a screen: one picture, and everything of the client's that is input. */
export function screenLine(input: (bytes: Buffer) => void) {
  const [ours, theirs] = duplexPair()
  let messages = 0
  theirs.on('error', () => undefined)
  theirs.resume()
  const write = ours.write.bind(ours) as (bytes: Buffer) => boolean
  ours.write = ((bytes: Buffer) => {
    // Version, sign-in, start, format and encodings come first, one by one.
    messages += 1
    if (messages > 5 && (bytes[0] === 4 || bytes[0] === 5)) input(Buffer.from(bytes))
    return write(bytes)
  }) as typeof ours.write
  theirs.write(screenOf(4, 2, [1, 2, 3]))
  return ours as unknown as Socket
}

/** A folder with one real socket, for the viewer's look at who owns it. */
export async function deskFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'k-'))
  const rfb = join(folder, 'rfb.sock')
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(rfb, resolve))
  const paths: DeskPaths = {
    ...{ folder, rfb },
    ...{ control: join(folder, 'control.sock'), proxy: join(folder, 'proxy.sock') },
  }
  return {
    paths,
    close() {
      server.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

export interface KeeperWorld {
  keeper: LeaseKeeper
  lease(): LeaseView | Promise<LeaseView>
  /** Only of Score's own. */
  own: ScoreLease | null
}

/** Hermes' lease file, and a plugin that keeps it as Hermes' own functions do. */
export function hermesWorld(folder: string): KeeperWorld {
  const home = join(folder, 'home')
  const place = join(home, 'bot-desktop')
  mkdirSync(place, { recursive: true })
  let now = { holder: 'agent', viewer_id: null as string | null, epoch: 0 }
  const write = () => writeFileSync(join(place, 'lease.json'), JSON.stringify(now))
  write()
  const ask = (_: string, req: CommandRequest): Promise<RewindOutcome> => {
    const { holder, viewer_id, epoch } = now
    if (req.kind === 'desktop_take' && holder === 'agent')
      now = { holder: 'human', viewer_id: req.viewerId, epoch: epoch + 1 }
    if (req.kind === 'desktop_hand_back' && viewer_id === req.viewerId && epoch === req.epoch)
      now = { holder: 'agent', viewer_id: null, epoch: epoch + 1 }
    write()
    const lease = { holder: now.holder as 'agent', viewerId: now.viewer_id, epoch: now.epoch }
    return Promise.resolve({ status: 'done', turnsUndone: 0, rewoundCount: 0, lease })
  }
  return {
    keeper: hermesLeaseKeeper({ ask, profileHome: () => home }),
    lease: () => readLease(place),
    own: null,
  }
}

export function scoreWorld(clock: MadeUpClock, running: () => boolean = () => true): KeeperWorld {
  const own = createScoreLease({
    ...{ running, clock },
    used: () => undefined,
    letGo: () => Promise.resolve(),
  })
  return { keeper: own, lease: () => own.lease('builder'), own }
}

/** One start of Score over the desk `builder`. */
export function takeOverServer(options: {
  db: ScoreDb
  paths: DeskPaths
  clock: MadeUpClock
  world: KeeperWorld
  running?: () => boolean
}) {
  const { db, paths, clock, world, running = () => true } = options
  const input: InputSeen[] = []
  const lines: Socket[] = []
  const screens = new BotScreens({
    source: {
      place: () =>
        Promise.resolve(
          running() ? { folder: paths.folder, socket: paths.rfb } : { state: 'off' as const },
        ),
      lease: () => Promise.resolve(world.lease()),
    },
    connect() {
      const line = screenLine((bytes) => {
        const lease = world.own?.lease('builder')
        input.push({ bytes, lease: lease ?? { holder: 'human', viewerId: null, epoch: 0 } })
      })
      lines.push(line)
      return line
    },
    clock: () => clock.now(),
    onLost: (id, control) => takeovers.lost(id, control),
  })
  const takeovers = new BotTakeovers({
    ...{ screens, db, keeper: world.keeper },
    clock: () => clock.now(),
  })
  /** The box has ended, and its socket with it. */
  const deskEnds = () => lines.splice(0).forEach((line) => line.destroy())
  return { screens, takeovers, input, deskEnds }
}

export interface TakeRow {
  id: string
  state: string
  end_reason: string | null
}
export const rowsOf = (db: ScoreDb) =>
  db.sqlite
    .prepare('SELECT id, state, end_reason FROM bot_takeovers ORDER BY rowid')
    .all() as unknown as TakeRow[]

export function takeOverDb(): ScoreDb {
  const db = open()
  migrate(db, migrationDir)
  return db
}

/** Every value of every table, as text. */
export function everythingIn(db: ScoreDb): string {
  const tables = db.sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as unknown as { name: string }[]
  return tables
    .map(({ name }) => JSON.stringify(db.sqlite.prepare(`SELECT * FROM "${name}"`).all()))
    .join('\n')
}
