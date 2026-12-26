import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { carryStrangers, type Reached } from '../connector-sign-in/strangers.ts'
import { needTask } from '../score-tasks/rows.ts'
import { createTask, moveTask } from '../score-tasks/store.ts'
import { agentsLine, takesWork, whyNotNow } from './team-text.ts'

// Work that couldn't be given to the agent that was named (RT.U5-6). The giver gets the true reason and who takes work, and one
// other try; after that the person has a card with the way out, instead of an agent that goes on trying.

const NAMED = 10

function nameOf(sqlite: DatabaseSync, agentId: string): string {
  const row = sqlite
    .prepare("SELECT json_extract(detail, '$.name') AS name FROM agents_proj WHERE id = ?")
    .get(agentId)
  return typeof row?.['name'] === 'string' ? row['name'] : agentId
}

export const reasonFor = (sqlite: DatabaseSync, agentId: string): string =>
  `${nameOf(sqlite, agentId)} can’t take a task: ${whyNotNow(sqlite, agentId) ?? 'it isn’t ready for new work. Try again in a moment.'}`

interface Refused {
  chainId: string
  giver: string
  to: string
  title: string
  body?: string | undefined
}
const Row = z.object({ n: z.int(), tries: z.int(), taskId: z.string().nullable() }).optional()
const same = (text: string | undefined) => (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
/** The same work is known by its title or by its text: a second try often changes one of them. */
const known = (sqlite: DatabaseSync, { chainId, giver, title, body }: Refused) =>
  Row.parse(
    sqlite
      .prepare(
        `SELECT rowid AS n, tries, task_id AS taskId FROM refused_gives
         WHERE chain_id = ?1 AND giver = ?2 AND (title = ?3 OR (?4 != '' AND body = ?4)) ORDER BY rowid LIMIT 1`,
      )
      .get(chainId, giver, same(title), same(body)),
  )
const DECIDES = (key: string) =>
  `The person has a card for it now, ${key}, and decides who does it. Don’t try again: tell them in a sentence.`

/** What the giver is told when the person has a card for this work; undefined: there is none. */
export function hasCard(sqlite: DatabaseSync, work: Refused): string | undefined {
  const id = known(sqlite, work)?.taskId
  return id == null ? undefined : DECIDES(`T-${needTask(sqlite, id).n}`)
}

/** Counts it. The text is for the agent; the second time there is a task for the person, one for the same work. */
export function noteRefusal(
  sqlite: DatabaseSync,
  work: Refused,
  who: Reached,
  reason: string,
  now: string,
): { text: string; drafts: DomainEventDraft[] } {
  const { chainId, giver, to, title, body } = work
  const before = known(sqlite, work)
  const tries = (before?.tries ?? 0) + 1
  if (before)
    sqlite.prepare('UPDATE refused_gives SET tries = ? WHERE rowid = ?').run(tries, before.n)
  else
    sqlite
      .prepare(
        'INSERT INTO refused_gives (chain_id, giver, title, body, tries) VALUES (?, ?, ?, ?, 1)',
      )
      .run(chainId, giver, same(title), same(body))
  const others = agentsLine(sqlite, giver).filter((line) => !line.startsWith(`- ${to} `) && line !== `- ${to}`) // prettier-ignore
  const takers = others.length
    ? `These take work:\n${others.slice(0, NAMED).join('\n')}`
    : 'No other agent takes work now.'
  if (!before)
    return {
      text: `${reason}\n${takers}\nTry one other way at most, or do it yourself. Else tell the person this reason.`,
      drafts: [],
    }
  const made = createTask(
    sqlite,
    { ...{ title, body, createdBy: giver, origin: 'agent', wanted: false } },
    now,
  )
  const { id, key } = made.task
  // Its text may be a mail's: whoever does it then has the mark, as with work that was given.
  carryStrangers(sqlite, who, { kind: 'task', id })
  sqlite.prepare('UPDATE refused_gives SET task_id = ? WHERE rowid = ?').run(id, before.n)
  const blocked = moveTask(sqlite, id, 'block', now, {
    text: `${reason} Give it to another agent, or leave it.`,
    need: 'problem',
  })
  return { text: `${reason}\n${DECIDES(key)}`, drafts: [...made.drafts, ...blocked.drafts] }
}

export const canTake = (sqlite: DatabaseSync, agentId: string): boolean =>
  takesWork(sqlite, agentId) && whyNotNow(sqlite, agentId) === null
