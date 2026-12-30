import { connect } from 'node:net'
import type { Duplex } from 'node:stream'
import type { DeskId } from '../types.ts'
import { createDesktop } from './desktop.ts'
import { createDriverLine, type LineLimits } from './driver-line.ts'
import type { Desktop } from './types.ts'

// Score's hold on the desktop of each desk, as `browser-lines.ts` has it on the browsers. The program there takes one client for its
// whole life and hears nothing by itself, so the line stays while a person drives; what counts is that nothing goes on then.

export interface DesktopLines {
  /** Connected when it is first needed. Only inside `ScoreLease.act`. */
  of(id: DeskId, controlSocket: string): Desktop
  /** Before a person drives: resolves when the last action has ended, also one that nobody waited for any more. */
  letGo(id: DeskId): Promise<void>
  /** The desk went off. */
  drop(id: DeskId): void
  close(): void
}

export function createDesktopLines(deps: {
  connect?: ((path: string) => Duplex) | undefined
  /** Tests: shorter ones. */
  limits?: LineLimits | undefined
  /** The line ended, and Score didn't end it: nobody can operate this desktop any more. `why`: see `createDriverLine`. */
  onLost(this: void, id: DeskId, why: string | null): void
}): DesktopLines {
  const lines = new Map<DeskId, Desktop>()
  const drop = (id: DeskId) => {
    const desktop = lines.get(id)
    lines.delete(id)
    desktop?.close()
  }
  return {
    of(id, controlSocket) {
      let desktop = lines.get(id)
      if (!desktop) {
        const socket = (deps.connect ?? ((path) => connect(path)))(controlSocket)
        const made = createDesktop(
          createDriverLine(socket, deps.limits, (why) => {
            if (lines.get(id) !== made) return
            lines.delete(id)
            deps.onLost(id, why)
          }),
        )
        lines.set(id, (desktop = made))
      }
      return desktop
    },
    letGo: (id) => lines.get(id)?.settled() ?? Promise.resolve(),
    drop,
    close() {
      for (const id of [...lines.keys()]) drop(id)
    },
  }
}
