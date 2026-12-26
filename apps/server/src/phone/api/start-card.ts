import { fromWhom, type AppStartCard, type TaskDetail } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { chatName, nameOf } from '../../domain/plain-names.ts'
import { startDigest } from '../proofs.ts'
import type { AppApiDeps } from './context.ts'

// Work that waits for the person's Start, as a card of the app (decisions 230 and 232): every word that its agent will get, each
// with whose it is and whether it may come from outside. The phone shows all of it and signs exactly that.

/** Of the whole text. More than that nobody reads on a phone. */
const TEXT_MAX = 16_000
const ON_THE_WEB = 'Read it and start it in Score on the web.'
const NO_KEY = 'This phone has no fingerprint reader, so work is started in Score on the web.'

/** Null: it waits for no Start. */
export function startCard(
  sqlite: DatabaseSync,
  task: TaskDetail,
  /** Whether the phone that asks has its second key. */
  approves: boolean,
  { openingFor, showsAll }: Pick<AppApiDeps, 'openingFor' | 'showsAll'>,
): AppStartCard | null {
  const { need, start, assignee } = task
  if ((need?.kind !== 'start' && need?.kind !== 'late') || assignee === null) return null
  const { opening } = openingFor(sqlite, task.id)
  if (!opening || !start) return null
  const card = {
    ...{ id: task.id, key: task.key, title: task.title },
    ...{ agentId: assignee, agentName: nameOf(sqlite, assignee) },
    chatName: task.roomId === null ? null : chatName(sqlite, task.roomId),
    ...{ changedAt: task.updatedAt, kind: need.kind, why: need.why },
    ...{
      at: start.at,
      late: start.late,
      rule: start.rule,
      after: start.after.map(({ key }) => key),
    },
    folders: need.folders ?? [],
    parts: opening.map((part) => ({
      ...{ kind: part.kind, from: fromWhom(part, (by) => nameOf(sqlite, by)) },
      ...{ lead: part.lead, text: part.text, quoted: part.quoted, outside: part.outside },
    })),
  }
  const words = [
    ...[card.title, card.agentName, card.chatName ?? '', ...card.folders],
    ...card.parts.flatMap(({ from, lead, text }) => [from ?? '', lead, text]),
  ].join('\n')
  const whole = words.length <= TEXT_MAX && showsAll(words)
  return {
    ...card,
    digest: startDigest(card),
    onlyInScore: whole ? (approves ? null : NO_KEY) : ON_THE_WEB,
  }
}
