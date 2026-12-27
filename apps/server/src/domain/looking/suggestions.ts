import {
  ACTION_NAMES,
  AgentIdSchema,
  SUGGESTION_DAYS,
  SUGGESTIONS_MOST,
  SuggestedActionSchema,
  SuggestionSourceSchema,
  type ActionKind,
  type SuggestedAction,
  type Suggestion,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { eachRow, rowsOf, toConsole, type Troubles } from '../../db/row-by-row.ts'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import type { LookRead } from '../../runtimes/score/looking/run.ts'
import { canonicalJson, sha256 } from '../../runtimes/score/tools/digest.ts'
import { memoryFileLabel } from '../../knowledge/memory-notes.ts'
import { chatName } from '../plain-names.ts'
import { rulesFor } from '../main-agent/rules.ts'
import { takesWork } from '../main-agent/team-text.ts'
import { changed, jsonIn } from './pieces.ts'
import { findSource, NamedSourceSchema, sourceNow } from './sources.ts'

// What comes out of looking around: a short list in a form that Score checks. A model's words are shown to a person and nothing
// else; what a press does is one of four things, with a text that was stored before anybody saw it. The only SQL that writes
// `home_suggestions`, apart from switching all of it off.

const DAY_MS = 86_400_000
const TEXT_MOST = 6000
/** One line for a person: no breaks, no marks that nobody sees. */
const line = (most: number) =>
  z.string().max(20_000).transform((text) => redact(text.replace(/[\s\p{C}]+/gu, ' ').trim()).slice(0, most).toWellFormed()) // prettier-ignore
const body = z.string().max(TEXT_MOST).transform((text) => redact(text).toWellFormed().trim()) // prettier-ignore

const WantedSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('give'), agent: AgentIdSchema, title: line(200), text: body }),
  z.object({ do: z.literal('task'), title: line(200), text: body }),
  z.object({ do: z.literal('note'), title: line(100), text: body }),
  z.object({ do: z.literal('answer'), room: z.string().max(256).nullish(), text: body }),
])
const SaidSchema = z.object({
  title: line(140).refine(Boolean),
  why: line(300).refine(Boolean),
  source: NamedSourceSchema,
  action: z.unknown(),
})

/** The rule of step B that each press goes by. */
const KIND_OF: Readonly<Record<SuggestedAction['do'], ActionKind>> = {
  ...{ give: 'give', task: 'give', note: 'draft', answer: 'send' },
}
const forbidden = (sqlite: DatabaseSync, agentId: string, action: SuggestedAction): boolean =>
  rulesFor(sqlite, agentId)?.[KIND_OF[action.do]] === 'never'

/** A chat the person can write into; the main agent's own when none is named. */
function chatFor(sqlite: DatabaseSync, agentId: string, named: string | null | undefined) {
  const row = named
    ? sqlite.prepare("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(named) // prettier-ignore
    : sqlite.prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?").get(agentId) // prettier-ignore
  return row ? String(row['id']) : null
}
/** What the person's message would be read for: a command, or a name that calls somebody. */
const COMMANDS = /^\s*\/|(?:^|[^\p{L}\p{N}])@[\p{L}\p{N}]/mu

/** Null: it can't be done, so the suggestion has no button for it. */
function actionOf(sqlite: DatabaseSync, agentId: string, said: unknown): SuggestedAction | null {
  const { data: wanted } = WantedSchema.safeParse(said)
  if (!wanted) return null
  let action: SuggestedAction | null = null
  if (wanted.do === 'note') {
    const path = `Suggestions/${memoryFileLabel(wanted.title)}.md`
    if (wanted.text) action = { do: 'note', path, text: wanted.text }
  } else if (wanted.do === 'answer') {
    const roomId = chatFor(sqlite, agentId, wanted.room)
    if (roomId !== null && wanted.text && !COMMANDS.test(wanted.text))
      action = { do: 'answer', roomId, roomName: chatName(sqlite, roomId), text: wanted.text }
  } else if (wanted.title) {
    const { title, text } = wanted
    if (wanted.do === 'task') action = { do: 'task', title, text }
    else if (takesWork(sqlite, wanted.agent) && wanted.agent !== agentId)
      action = { do: 'give', agentId: wanted.agent, title, text }
  }
  return action && !forbidden(sqlite, agentId, action) ? action : null
}

export const digestOf = (action: SuggestedAction): string => sha256(canonicalJson(action))

const RowSchema = z.object({
  id: z.string(),
  agent_id: z.string(),
  at: z.string(),
  title: z.string(),
  why: z.string(),
  source: z.string().transform((text) => SuggestionSourceSchema.parse(JSON.parse(text))),
  source_key: z.string(),
  pieces: z.string().transform((text) => z.record(z.string(), z.string()).parse(JSON.parse(text))),
  action: z
    .string()
    .nullable()
    .transform((text) => (text === null ? null : SuggestedActionSchema.parse(JSON.parse(text)))),
  outside: z.literal([0, 1]).transform((value) => value === 1),
  state: z.enum(['open', 'done', 'not_now', 'over']),
  /** While it is open: the note that a press began to write. */
  link: z.string().nullable(),
})
export type SuggestionRow = z.infer<typeof RowSchema>

/**
 * Ends what is older than its days, what lost its source, what isn't as it was when it was read, what another main agent
 * suggested, and what can't be read.
 */
export function endOld(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
  troubles?: Troubles,
): number {
  // The clock was ahead when it was stored: its days begin now.
  sqlite.prepare("UPDATE home_suggestions SET at = ?1 WHERE state = 'open' AND at > ?1").run(now)
  const good = new Set(openSuggestions(sqlite, agentId, now, troubles).map(({ id }) => id))
  const over = sqlite
    .prepare("SELECT id FROM home_suggestions WHERE state = 'open'")
    .all()
    .map(({ id }) => String(id))
    .filter((id) => !good.has(id))
  for (const id of over) endSuggestion(sqlite, id, 'over', null, now)
  return over.length
}
const counts = (sqlite: DatabaseSync, row: SuggestionRow, agentId: string, now: string): boolean =>
  row.state === 'open' &&
  row.agent_id === agentId &&
  Date.parse(now) - Date.parse(row.at) < SUGGESTION_DAYS * DAY_MS &&
  stateOf(sqlite, row) === 'same'
const stateOf = (sqlite: DatabaseSync, { source, source_key: key, pieces }: SuggestionRow) =>
  sourceNow(sqlite, { kind: source.kind, key, pieces })

export const openSuggestions = (
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
  troubles: Troubles = toConsole,
): SuggestionRow[] =>
  eachRow(
    rowsOf(sqlite.prepare("SELECT * FROM home_suggestions WHERE state = 'open' ORDER BY rowid")),
    ({ id }) => `Suggestion ${String(id)}`,
    (row) => [RowSchema.parse(row)].filter((one) => counts(sqlite, one, agentId, now)),
    troubles,
  )

export const viewOf = (
  sqlite: DatabaseSync,
  { agent_id, id, title, why, source, at, action: stored, outside }: SuggestionRow,
): Suggestion => {
  // The person said Never since: the words stay, the button goes.
  const action = stored && forbidden(sqlite, agent_id, stored) ? null : stored
  return { id, title, why, source, at, action, outside, digest: action && digestOf(action) }
}

/** What was said before about this source, the newest first. */
const before = (sqlite: DatabaseSync, key: string): SuggestionRow | undefined => {
  const row = sqlite
    .prepare(
      'SELECT * FROM home_suggestions WHERE source_key = ? ORDER BY at DESC, rowid DESC LIMIT 1',
    ) // prettier-ignore
    .get(key)
  return row === undefined ? undefined : RowSchema.parse(row)
}

/**
 * Stores what is new and good of a reply. The matter of a suggestion is its source: a model can word the same thing in any
 * number of ways, so one source is suggested once, and again only when it has changed. Answers how many were stored.
 */
export function storeSuggestions(
  sqlite: DatabaseSync,
  {
    agentId,
    text,
    reads,
    given,
    outside,
  }: {
    agentId: string
    text: string
    reads: readonly LookRead[]
    given: ReadonlyMap<string, string>
    outside: boolean
  },
  now: string,
): number {
  const { data: reply } = z.object({ suggestions: z.array(z.unknown()) }).safeParse(jsonIn(text))
  // One that isn’t as it was makes room for the same source as it is now.
  endOld(sqlite, agentId, now)
  let room = SUGGESTIONS_MOST - openSuggestions(sqlite, agentId, now).length
  let stored = 0
  for (const one of reply?.suggestions.slice(0, 20) ?? []) {
    const { data: said } = SaidSchema.safeParse(one)
    const source = said && findSource(sqlite, said.source, reads, given)
    if (!said || !source || room <= 0) continue
    const last = before(sqlite, source.key)
    if (last && (last.state === 'open' || !changed(last.pieces, source.pieces))) continue
    const { kind, label, link, key, pieces } = source
    const action = actionOf(sqlite, agentId, said.action)
    sqlite
      .prepare(
        `INSERT INTO home_suggestions (id, agent_id, at, title, why, source, source_key, pieces, action, outside)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ...[`sg_${randomUUID()}`, agentId, now, said.title, said.why],
        ...[JSON.stringify({ kind, label: redact(label), link }), key, JSON.stringify(pieces)],
        ...[action && JSON.stringify(action), Number(outside)],
      )
    room -= 1
    stored += 1
  }
  return stored
}

/** Before a note is written: a second press after a crash finds it by that name. */
export const beginNote = (sqlite: DatabaseSync, id: string, path: string | null): void =>
  void sqlite
    .prepare("UPDATE home_suggestions SET link = ? WHERE id = ? AND state = 'open'")
    .run(path, id)

export function endSuggestion(
  sqlite: DatabaseSync,
  id: string,
  state: 'done' | 'not_now' | 'over',
  link: string | null,
  now: string,
): void {
  sqlite
    .prepare(
      "UPDATE home_suggestions SET state = ?, ended_at = ?, link = ? WHERE id = ? AND state = 'open'",
    )
    .run(state, now, link, id)
}

const GONE = 'This suggestion isn’t there any more.'
const CHANGED = 'This has changed since. Look again.'
/** For a press, in its transaction: everything that has to be so for it to do anything. */
export function needOpen(sqlite: DatabaseSync, agentId: string | null, id: string, now: string) {
  const found = sqlite.prepare('SELECT * FROM home_suggestions WHERE id = ?').get(id)
  const row = found === undefined ? null : RowSchema.parse(found)
  if (!row || row.agent_id !== agentId) throw new HttpError(409, 'gone', GONE)
  // It may have been closed for that just now, while the page still showed it.
  if ((row.state === 'open' || row.state === 'over') && stateOf(sqlite, row) === 'changed')
    throw new HttpError(409, 'changed', CHANGED)
  if (!counts(sqlite, row, agentId, now)) throw new HttpError(409, 'gone', GONE)
  return row
}
/** The action, once the person has seen what has to be seen. `seen`: the digest of the text the page showed whole. */
export function needAction(
  sqlite: DatabaseSync,
  row: SuggestionRow,
  seen: string | undefined,
): SuggestedAction {
  const { action, outside, agent_id: agentId } = row
  if (!action) throw new HttpError(422, 'no_action', 'There is nothing to do here, only to read.')
  const kind = KIND_OF[action.do]
  if (forbidden(sqlite, agentId, action))
    throw new HttpError(
      403,
      'rule_never',
      `Your rule for “${ACTION_NAMES[kind]}” is Never. Change it in Settings, Rules, first.`,
    )
  if (seen !== undefined ? seen !== digestOf(action) : outside)
    throw new HttpError(409, 'not_seen', 'Read the whole text first. It holds words from outside.')
  return action
}
