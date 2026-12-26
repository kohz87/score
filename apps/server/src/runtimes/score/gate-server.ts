import type { ServerAnswer } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { changeLists } from '../../domain/approval-lists.ts'
import { lookOf } from '../../domain/looking/looks.ts'
import { answeredBefore, keepAnswered } from '../../domain/mcp-servers/answered.ts'
import { mcpServerRow } from '../../domain/mcp-servers/store.ts'
import { MCP_SAID } from '../../net/mcp-errors.ts'
import { shownOn } from './gate-facts.ts'
import { look, type Seen, type Wanted } from './gate-ledger.ts'
import {
  answerOf,
  endNextAfter,
  insertList,
  noteCall,
  noteSaid,
  pressFor,
  recordConfirm,
  sameFields,
  type ListedWanted,
  type Listing,
} from './gate-lists.ts'
import type { createWaiting, WaitDeps } from './gate-wait.ts'
import type { Allowed } from './tools/allowed.ts'
import { keepable, valuesOf } from './tools/answered-question.ts'
import { callDigest, sha256 } from './tools/digest.ts'
import { asksTitle, listCommand } from './tools/list-card.ts'
import type { ServerQuestion, ServerSaid } from './tools/server-question.ts'

// What a connector's server asks about a call that runs (RT.R3-31). Only a person says yes: on a card with the
// server's words, or with the press on Score's own card when they answered this very question for good before. Each yes is on disk
// before it goes out, and the database refuses one for a call that nobody saw, ticked and allowed (0158). Everything else is a no.

export interface ServerAsk {
  allowed: Allowed
  question: ServerQuestion
  /** Nothing was asked about this call before it, shown to a person or not. */
  first: boolean
  /** Aborted when the call is over: then nobody needs an answer any more. */
  over: AbortSignal
}
export interface ServerGate {
  /** The yes of the person's press on Score's card, for a question they answered for good before; null: they have to read it. */
  pressed(ask: ServerAsk): Promise<ServerAnswer | null>
  /** One card for all that ask the same thing. The answers are in the order of `asks`. */
  ask(asks: readonly ServerAsk[], signal: AbortSignal): Promise<readonly ServerSaid[]>
}
interface Asking extends Pick<ServerAsk, 'question' | 'over'> {
  call: ListedWanted
}
/** The calls that run now, as they were asked. */
export type Running = ReadonlyMap<string, { wanted: Wanted; listing: () => Omit<Listing, 'shown'> }>

type Cards = Pick<ReturnType<typeof createWaiting>, 'ask' | 'submit'>

const NOBODY = 'Nobody is here to answer the question of the server, so Score declined it.'
const NOT_ASKED = 'Score couldn’t show the question of the server, so it declined it.'
const SAID_NO = 'The person said no to the question of the server.'
const LEFT_OUT = 'The person left this one out when the server asked.'
const NO_ANSWER = 'Nobody answered the question of the server within an hour, so Score declined it.'
const ITS_WORDS = 'The connector itself asks before it goes on. What it says are its own words.'

const no = (why: string): ServerSaid => ({ answer: { action: 'decline' }, why })
const WHY: Partial<Record<Seen, string>> = {
  expired: NO_ANSWER,
  left_out: LEFT_OUT,
  other_tool: MCP_SAID.changed,
}
const notGo = (seen: Seen): ServerSaid => no(WHY[seen] ?? SAID_NO)
const CANCEL: ServerSaid = { answer: { action: 'cancel' }, why: null }

export function createServerGate(deps: WaitDeps, cards: Cards, running: Running): ServerGate {
  const { db, clock, onError } = deps
  const iso = () => new Date(clock.now()).toISOString()

  const listed = ({ allowed }: ServerAsk): ListedWanted | null => {
    const found = running.get(allowed.requestId)
    if (found?.wanted.checked.tool !== 'mcp') return null
    const { wanted, listing } = found
    const checked = wanted.checked as ListedWanted['checked']
    const shown = shownOn(checked, null)
    if (!shown?.ok) return null
    const digest = callDigest(checked, wanted.place)
    return { ...wanted, checked, digest, listing: { ...listing(), shown: shown.text } }
  }

  const askTogether = async (
    group: readonly Asking[],
    signal: AbortSignal,
  ): Promise<readonly ServerSaid[]> => {
    const calls = group.map(({ call }) => call)
    const asked = group.map(({ question }) => question)
    const [first] = calls as [ListedWanted]
    const answer = await cards.ask(
      {
        calls,
        requestId: `${first.requestId}:q${db.read((sqlite) => askedBefore(sqlite, first.requestId)) + 1}`,
        digest: sha256(JSON.stringify([calls.map(({ digest }) => digest), asked])),
        insert(sqlite, row) {
          const { serverId } = first.checked
          const { agentId, runId, place } = first
          const label = mcpServerRow(sqlite, serverId)?.label ?? serverId
          const description = `${asksTitle(label, calls.length)}\n${ITS_WORDS}`
          const command = listCommand(calls.map(({ listing }) => listing.shown))
          const ask = { ...row, agentId, runId, place, command, description }
          const list = { server: { id: serverId, label }, calls, asked, offersNext: false }
          insertList(sqlite, { ...ask, grant: null, patternKeys: [] }, list)
        },
      },
      signal,
      allAborted(group.map(({ over }) => over)),
    )
    if (answer.is === 'stopped' || answer.is === 'over') return calls.map(() => CANCEL)
    if (answer.is === 'unchecked') return calls.map(() => no(NOT_ASKED))
    const { approvalId, seen } = answer
    let kept = false
    const said = calls.map((call, at): ServerSaid => {
      // What is written down as said to the server has to go out.
      if (group[at]!.over.aborted) return CANCEL
      if (seen[at] !== 'go') return notGo(seen[at]!)
      try {
        return db.durableTx((sqlite): ServerSaid => {
          // Once more, in the write that lets the yes out.
          const now = look(sqlite, approvalId, call, deps)
          if (now !== 'go') return notGo(now)
          const said = answerOf(sqlite, approvalId)
          if (said) {
            const { content: answer, remember } = said
            const pattern = remember && keepable(group[at]!.question, valuesOf(call.listing))
            if (pattern) keepAnswered(sqlite, call.checked, { approvalId, pattern, answer }, iso())
            kept ||= Boolean(pattern)
            recordConfirm(sqlite, { requestId: call.requestId, approvalId }, iso())
            noteCall(sqlite, call.requestId, 'running')
          }
          return said
            ? { answer: { action: 'accept', content: said.content }, why: null }
            : no(SAID_NO)
        })
      } catch (error) {
        onError(error)
        return no(NOT_ASKED)
      }
    })
    // The connector's page shows what was answered for good.
    if (kept) {
      const data = { id: first.checked.serverId }
      cards.submit(first, () => [{ type: 'connector.updated', data }]).catch(onError)
    }
    return said
  }

  return {
    async pressed(asks) {
      const call = listed(asks)
      if (!call) return null
      const { question, first, over } = asks
      const { requestId, runId, checked } = call
      try {
        await cards.submit(call, (sqlite) =>
          changeLists(sqlite, iso(), () => noteSaid(sqlite, requestId, question)),
        )
        return db.durableTx((sqlite) => {
          const press = pressFor(sqlite, requestId)
          if (!press || over.aborted || lookOf(sqlite, runId)) return null
          // A press answers the first question. What is asked after that is another one, and a “no” to one stays a “no”; the
          // database refuses it too (0158).
          if (!first) return null
          // The rule may have become Never while the call was on its way.
          if (look(sqlite, press.approvalId, call, deps) !== 'go') return null
          const known = answeredBefore(sqlite, checked, question, press)
          if (!known) return null
          const { approvalId } = press
          recordConfirm(sqlite, { requestId, approvalId, questionId: known.id }, iso())
          return known.answer
        })
      } catch (error) {
        onError(error)
        return null
      }
    },
    async ask(asks, signal) {
      const said: ServerSaid[] = asks.map(() => CANCEL)
      const groups: (Asking & { at: number })[][] = []
      asks.forEach((one, at) => {
        const call = listed(one)
        if (one.over.aborted) return
        if (!call) return void (said[at] = no(NOT_ASKED))
        // Only a run that looks around by itself has nobody.
        if (db.read((sqlite) => lookOf(sqlite, call.runId))) return void (said[at] = no(NOBODY))
        const { question, over } = one
        const same = groups.find(
          ([first]) =>
            sameFields(first!.question.fields, question.fields) &&
            first!.call.checked.serverId === call.checked.serverId &&
            first!.call.checked.name === call.checked.name,
        )
        if (same) same.push({ at, call, question, over })
        else groups.push([{ at, call, question, over }])
      })
      for (const group of groups) {
        if (signal.aborted) break
        const answers = await askTogether(group, signal)
        group.forEach(({ at }, index) => (said[at] = answers[index]!))
      }
      const nos = asks.flatMap(({ allowed: { requestId } }, at) => {
        const why = said[at]!.why
        return why === SAID_NO || why === LEFT_OUT ? [{ requestId, why }] : []
      })
      if (nos.length > 0 && !signal.aborted)
        await cards
          .submit(asks[0]!.allowed, (sqlite) =>
            changeLists(sqlite, iso(), () =>
              nos.flatMap(({ requestId, why }) => {
                endNextAfter(sqlite, requestId)
                return noteCall(sqlite, requestId, 'left_out', why)
              }),
            ),
          )
          .catch(onError)
      return said
    },
  }
}

/** How often a server asked about this call already. */
const askedBefore = (sqlite: DatabaseSync, requestId: string): number =>
  (
    sqlite
      .prepare('SELECT count(*) AS n FROM approvals WHERE request_id LIKE ? AND origin = ?')
      .get(`${requestId}:q%`, 'score-agent') as { n: number }
  ).n

/** Aborted once each of them is. */
function allAborted(signals: readonly AbortSignal[]): AbortSignal {
  const all = new AbortController()
  let left = signals.length
  const one = () => {
    left -= 1
    if (left === 0) all.abort()
  }
  for (const signal of signals)
    if (signal.aborted) one()
    else signal.addEventListener('abort', one, { once: true })
  return all.signal
}

/** How a call ended, on the cards it stands on. */
export async function noteEnded(
  { db, clock }: Pick<WaitDeps, 'db' | 'clock'>,
  cards: Pick<Cards, 'submit'>,
  requestId: string,
  state: 'ok' | 'error' | 'unknown',
  why?: { by: 'server' | 'score'; words: string },
): Promise<void> {
  if (!db.read((sqlite) => hasCall(sqlite, requestId))) return
  const now = state === 'ok' ? 'done' : state === 'unknown' ? state : wasRefused(why)
  await cards.submit({ agentId: 'lists' }, (sqlite) =>
    changeLists(sqlite, new Date(clock.now()).toISOString(), () => {
      if (state !== 'ok') endNextAfter(sqlite, requestId)
      return noteCall(sqlite, requestId, now, state === 'ok' ? null : (why?.words ?? null))
    }),
  )
}
const wasRefused = (why?: { by: 'server' | 'score' }) =>
  why?.by === 'server' ? 'refused' : 'failed'
const hasCall = (sqlite: DatabaseSync, requestId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM approval_list_calls WHERE request_id = ?').get(requestId) !==
  undefined
