import type { BoardUndoRequest, StoredBoardChange, StreamEvent } from '@score/contract'
import { ApiError } from '../../data/api.ts'
import { createBoardSession, type BoardApi, type BoardSession } from './board-session.ts'
import type { BoardStorage } from './board-store.ts'
import { agentOf, type TestBoard } from './board-test-server.ts'
import type { Act } from './undo-list.ts'

// One browser on the scripted server, for the tests of a session: every request waits until the test lets it through, and events,
// timers and the connection are the test's. Not part of the app.

/** Lets every answer that is there be read. */
export const settle = async () => {
  for (let at = 0; at < 30; at++) await Promise.resolve()
}

export class Browser {
  session!: BoardSession
  online = true
  open: (() => void)[] = []
  timers = new Set<() => void>()
  waits = new Map<() => void, number>()
  inbox: StoredBoardChange[] = []
  listener: ((event: StreamEvent) => void) | undefined
  control: (() => void) | undefined
  kept = new Map<string, string>()
  acts = new Map<string, readonly Act[]>()
  undos: BoardUndoRequest[] = []
  calls = 0
  storage: BoardStorage = {
    getItem: (key) => this.kept.get(key) ?? null,
    setItem: (key, value) => void this.kept.set(key, value),
    removeItem: (key) => void this.kept.delete(key),
  }

  constructor(
    readonly server: TestBoard,
    readonly by = agentOf('one'),
  ) {
    this.enter()
  }
  /** The answer waits until the test lets it through; `lost` after the server has done its part. */
  private ask<T>(run: () => T): Promise<T> {
    this.calls++
    return new Promise((resolve, reject) => {
      this.open.push(() => {
        if (!this.online) return reject(new TypeError('Failed to fetch'))
        try {
          const answer = structuredClone(run())
          if (this.lose) reject(new ApiError(0, 'network_error', 'lost'))
          else resolve(answer)
        } catch (error) {
          reject(error as Error)
        }
      })
    })
  }
  lose = false
  api: BoardApi = {
    load: () => this.ask(() => this.server.read()),
    since: (_, seq) => this.ask(() => this.server.since(seq)),
    send: (_, changes) => this.ask(() => this.server.send(changes, this.by)),
    undo: (_, request) =>
      this.ask(() => {
        this.undos.push(request)
        return this.server.undo(request, this.by)
      }),
  }
  enter() {
    this.session = createBoardSession(this.server.id, {
      ...{ api: this.api, storage: this.storage, acts: this.acts },
      stream: {
        subscribe: (listener) => {
          this.listener = listener
          return () => {
            if (this.listener === listener) this.listener = undefined
          }
        },
        onControl: (listener) => {
          this.control = listener
          return () => {
            if (this.control === listener) this.control = undefined
          }
        },
      },
      later: (run, ms) => {
        this.timers.add(run)
        this.waits.set(run, ms)
        return () => this.timers.delete(run)
      },
    })
    this.session.start()
  }
  async answer(at = 0) {
    this.open.splice(at % (this.open.length || 1), 1)[0]?.()
    await settle()
  }
  async hear(at: number, twice: boolean) {
    if (!this.inbox.length) return
    const index = at % this.inbox.length
    const change = this.inbox[index]!
    if (!twice) this.inbox.splice(index, 1)
    this.listener?.({
      ...{ seq: change.seq, ts: change.at, type: 'board.changed' },
      data: { boardId: this.server.id, changes: [change] },
    } as StreamEvent)
    await settle()
  }
  async tick() {
    const timers = [...this.timers]
    this.timers.clear()
    timers.forEach((run) => run())
    await settle()
  }
}
