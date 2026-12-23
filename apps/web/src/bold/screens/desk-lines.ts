import type { WatchFrame } from '@score/contract'
import { stageAt, terminalHistory, type Surface } from '../../routes/watch/watch-model.ts'

type Terminal = NonNullable<WatchFrame['terminal']>

/** What stands on an agent's desktop at one step: the window in front, the others behind it, all from recorded steps. */
export type DeskStep = {
  front: WatchFrame
  /** The other surfaces' last step, in a fixed order. */
  behind: WatchFrame[]
  /** The commands before the one in front, oldest first. */
  history: Terminal[]
}

const SURFACES: Surface[] = ['terminal', 'editor', 'browser']

/** The desktop at `seq` (null: the newest step). `chosen` brings another surface to the front. */
export function deskAt(
  frames: WatchFrame[],
  seq: number | null = null,
  chosen: Surface | null = null,
): DeskStep | null {
  const { front, bySurface } = stageAt(frames, seq)
  const shown = (chosen && bySurface[chosen]) || front
  if (!shown) return null
  return {
    front: shown,
    behind: SURFACES.flatMap((name) => {
      const frame = name === shown.surface ? undefined : bySurface[name]
      return frame ? [frame] : []
    }),
    history:
      shown.surface === 'terminal'
        ? terminalHistory(frames, shown.seq).flatMap((frame) =>
            frame.terminal ? [frame.terminal] : [],
          )
        : [],
  }
}

/** The last lines of the terminal, as a card has room for: only what was recorded, never a filler. */
export function lastLines(history: Terminal[], current: Terminal, count: number): string[] {
  return [...history, current]
    .flatMap((entry) => [
      `$ ${entry.command}`,
      ...entry.output
        .replace(/\n+$/, '')
        .split('\n')
        .filter((line, at) => line || at > 0),
    ])
    .slice(-count)
}
