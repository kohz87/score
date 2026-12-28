import type { LongWork } from '../../packages/contract/src/long-work.ts'
import { outputOf } from '../../apps/server/src/runtimes/coding/long-work/output-file.ts'
import type { TaskStop } from '../../apps/server/src/runtimes/coding/long-work/host.ts'
import type { Turn, TurnControl } from './turn.ts'

/**
 * Presses Stop beside one line of "Running now", once, as soon as Score itself would offer it. Score knows a command by the id of its
 * call: the program's list only has the model's words for it, which may be any.
 */
export function stopOne(pick: (work: LongWork) => { id: string } | undefined, afterMs = 0) {
  let id: string | undefined
  /** A file that the program named and Score doesn't take for its own. */
  let unread: string | null = null
  let said: TaskStop | 'not sent' | 'no answer' = 'not sent'
  return {
    during: (_record: unknown, { host, work }: TurnControl): void => {
      const now = work.value(new Date().toISOString())
      const files = now.commands.map(({ id: one }) => [work.fileOf(one), one] as const)
      unread = files.find(([file, one]) => file !== null && !outputOf(file, one))?.[0] ?? null
      if (id !== undefined) return
      const found = pick(now)
      if (!found || !work.canStop(found.id)) return
      id = found.id
      const press = () => {
        said = 'no answer'
        void host.stopTask(found.id).then((answer) => (said = answer))
      }
      if (afterMs === 0) press()
      else setTimeout(press, afterMs)
    },
    /** Null: it was ended, and the program said so. */
    wrong: ({ work }: Turn): string | null => {
      if (id === undefined) return 'Stop was never sent: Score didn’t see it as open'
      if (said === 'not sent' || said === 'gone')
        return 'Stop was never sent: it was over before the press'
      const one = [...work.commands, ...work.agents].find((task) => task.id === id)
      if (one?.state !== 'stopped') return 'Stop was sent and nothing ended'
      if (said !== 'stopped') return 'Stop was sent and it ended, but the program didn’t say so'
      return unread && `Score can’t read what a command wrote: ${unread}`
    },
  }
}
