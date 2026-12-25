import { isPersonalRuntime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isCodingId, runtimeOfAgent } from '../../engines/engine-of.ts'
import { outsideReached, type Reached } from '../connector-sign-in/strangers.ts'
import type { AsksStart } from '../score-tasks/needs.ts'
import { readTaskRow } from '../score-tasks/rows.ts'
import { workOrigin, type WorkOrigin } from '../work/origin.ts'
import { taskOfJob } from './giver.ts'
import { rulesFor } from './rules.ts'
import { startsAnyway } from './start-anyway.ts'

// Whether work that an agent gives to another starts by itself, or waits for the person with a card (RT.U5-6, decision 230). THE
// place for it: `tasks.give` and `tasks.create` ask here, in the transaction that makes the task.

/** So often work may be passed on after a person had a hand in it, and so many tasks may come of it. */
export const CHAIN_DEPTH = 5
export const CHAIN_TASKS = 30

export const STARTS =
  'It starts by itself. You get the result here in a later turn, so don’t wait for it.'
const CARD =
  'The person has its card now, here and in the bell, with the whole text and a Start button. Say so in a sentence, and don’t say that it runs. Once they start it you get the result here in a later turn.'
/** What the giver is told of work that waits. */
export const WAITS: Readonly<Record<AsksStart, string>> = {
  outside: `It has NOT started: this chat holds words from the web, mail or other text of strangers. ${CARD}`,
  rule: `It has NOT started: the person wants to be asked before you give work out. ${CARD}`,
  chain: `It has NOT started: agents have passed this work on too many times. ${CARD}`,
  origin: `It has NOT started: no person began the work you are doing here. ${CARD}`,
}

export interface Giving {
  from: string
  to: string
  turn: { chainId: string; jobId: string | null }
  who: Reached
  /** It leads the open job of a group chat, where handing work to its members is what a lead does. */
  leads: boolean
}
export interface Decided {
  asksStart: AsksStart | undefined
  began: Exclude<WorkOrigin, 'person'> | undefined
  depth: number
  root: string
}

/** Where the work stands in its chain: one deeper than the task it was given out from. */
export function chainOf(
  sqlite: DatabaseSync,
  { chainId, jobId }: Giving['turn'],
): Pick<Decided, 'depth' | 'root'> {
  const own = jobId === null ? null : taskOfJob(sqlite, jobId)
  const task = own && readTaskRow(sqlite, own.id)
  return task
    ? { depth: task.depth + 1, root: task.root ?? task.id }
    : { depth: 1, root: `message:${chainId}` }
}

export function mayStart(sqlite: DatabaseSync, giving: Giving): Decided {
  const { from, to, turn, who, leads } = giving
  const origin = workOrigin(sqlite, turn)
  const chain = chainOf(sqlite, turn)
  const made = Number(
    sqlite.prepare('SELECT count(*) AS n FROM score_tasks WHERE root = ?').get(chain.root)?.['n'],
  )
  const rules = rulesFor(sqlite, from)
  const program = isCodingId(sqlite, to)
  const asks = (): AsksStart | undefined => {
    // Decision 200: a program on the person's own plan does nothing that no person began. In a group job that a schedule or an app
    // began its lead goes on handing work to the others.
    if (origin !== 'person' && (!leads || isPersonalRuntime(runtimeOfAgent(sqlite, to))))
      return 'origin'
    // What a lead gives to its members in the job it leads is no different from a hand-off there.
    if (
      (rules !== null || !leads || program) &&
      outsideReached(sqlite, who) &&
      !(rules !== null && startsAnyway(sqlite, from, to))
    )
      return 'outside'
    if (rules !== null && rules.give !== 'do') return 'rule'
    return chain.depth > CHAIN_DEPTH || made >= CHAIN_TASKS ? 'chain' : undefined
  }
  return { asksStart: asks(), began: origin === 'person' ? undefined : origin, ...chain }
}
