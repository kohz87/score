import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { createTask, moveTask } from '../score-tasks/store.ts'
import { agentsLine, takesWork, whyNotNow } from './team-text.ts'

// Work that couldn't be given to the agent that was named (RT.U5-6). The giver gets the true reason and who takes work, and one
// other try; after that the person has a card with the way out, instead of an agent that goes on trying.

const TRIES = 2
const NAMED = 10

function nameOf(sqlite: DatabaseSync, agentId: string): string {
  const row = sqlite
    .prepare("SELECT json_extract(detail, '$.name') AS name FROM agents_proj WHERE id = ?")
    .get(agentId)
  return typeof row?.['name'] === 'string' ? row['name'] : agentId
}

export const reasonFor = (sqlite: DatabaseSync, agentId: string): string =>
  `${nameOf(sqlite, agentId)} can’t take a task: ${whyNotNow(sqlite, agentId) ?? 'it isn’t ready for new work. Try again in a moment.'}`

/** Counts it for the chain. The text is for the agent; the second time there is a task for the person. */
export function noteRefusal(
  sqlite: DatabaseSync,
  { chainId, giver, to, title, body }: { chainId: string; giver: string; to: string; title: string; body?: string | undefined }, // prettier-ignore
  reason: string,
  now: string,
): { text: string; drafts: DomainEventDraft[] } {
  const row = sqlite
    .prepare(
      `INSERT INTO refused_gives (chain_id, giver, tries) VALUES (?, ?, 1)
       ON CONFLICT (chain_id, giver) DO UPDATE SET tries = tries + 1 RETURNING tries`,
    )
    .get(chainId, giver)
  const others = agentsLine(sqlite, giver).filter((line) => !line.startsWith(`- ${to} `) && line !== `- ${to}`) // prettier-ignore
  const takers = others.length
    ? `These take work:\n${others.slice(0, NAMED).join('\n')}`
    : 'No other agent takes work now.'
  if (Number(row?.['tries']) < TRIES)
    return {
      text: `${reason}\n${takers}\nTry one other way at most, or do it yourself. Else tell the person this reason.`,
      drafts: [],
    }
  const made = createTask(
    sqlite,
    {
      ...{ title, body, createdBy: giver, origin: 'agent', wanted: false },
      key: `refused:${chainId}:${giver}:${randomUUID()}`,
    },
    now,
  )
  const blocked = moveTask(sqlite, made.task.id, 'block', now, {
    text: `${reason} Give it to another agent, or leave it.`,
    need: 'problem',
  })
  return {
    text: `${reason}\nThe person has a card for it now, ${made.task.key}, and decides who does it. Don’t try again: tell them in a sentence.`,
    drafts: [...made.drafts, ...blocked.drafts],
  }
}

export const canTake = (sqlite: DatabaseSync, agentId: string): boolean =>
  takesWork(sqlite, agentId) && whyNotNow(sqlite, agentId) === null
