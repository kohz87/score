import type { DatabaseSync } from 'node:sqlite'
import type { Approval } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import type { decideApproval } from '../domain/approval-decision.ts'
import { HttpError } from '../errors.ts'
import { decidedText } from './approval-text.ts'
import { askedNow, readApproval } from './cards.ts'
import { buttonOf, putOutbox, useButtons, type StoredButton } from './outbox.ts'
import { allowInbox, botOf, dropInbox, nextPress, setRoom, type InboxPress } from './store.ts'
import { chatName } from '../domain/plain-names.ts'
import { chatsOf } from './where.ts'

// A press on a button of ours (RT.U5-2, 5). The button brings only an id; what it means, whose it is and until when is read
// here. It leaves the inbox in the transaction that takes the answer, so it counts once.

export const DECIDED = 'This was already decided.'
const TOO_LATE = 'This was no longer waiting, so nothing was run.'
const OVER = 'This button doesn’t work any more.'
const OFF = 'Answering from Telegram is off. Open Score to answer.'

export interface PressDeps {
  db: ScoreDb
  clock: () => number
  /** Resolves when it is known what came of the answer, or after a moment. */
  decide(
    asked: { approvalId: string; choice: 'once' | 'deny' },
    also: NonNullable<Parameters<typeof decideApproval>[2]>,
  ): Promise<Approval>
}

/** What to say to it, and to which press; null: none waits. */
export async function pressOnce(
  deps: PressDeps,
): Promise<{ pressId: string; said: string } | null> {
  const { db, clock } = deps
  const press = db.read(nextPress)
  if (!press) return null
  const { pressId, data } = press.what
  const at = new Date(clock()).toISOString()
  const button = db.read((sqlite) => buttonOf(sqlite, data))
  const drop = (sqlite: DatabaseSync) => dropInbox(sqlite, [press.n])
  const say = (said: string) => ({ pressId, said })
  if (!button || button.userId !== press.userId) return (db.tx(drop), say(OVER))
  if (button.kind === 'approval') return say(await decided(deps, press, button, drop))
  if (button.endsAt <= at || button.usedAt !== null) return (db.tx(drop), say(OVER))
  return say(
    db.tx((sqlite) => {
      if (!drop(sqlite)) return ''
      if (button.kind === 'chat') return pick(sqlite, button, press.n, at)
      useButtons(sqlite, button, at)
      const ns = JSON.parse(button.about) as number[]
      return allowInbox(sqlite, ns, press.n) ? 'Score does it now.' : OVER
    }),
  )
}

function pick(sqlite: DatabaseSync, { about: roomId }: StoredButton, n: number, at: string) {
  if (!chatsOf(sqlite).some((chat) => chat.roomId === roomId)) return 'This chat is gone.'
  setRoom(sqlite, roomId)
  const text = `Your messages go to ${chatName(sqlite, roomId)} now.`
  const place = { roomId, jobId: null }
  putOutbox(sqlite, { origin: `picked:${n}`, body: { kind: 'text', text }, place }, at)
  return ''
}

async function decided(
  { clock, db, decide }: PressDeps,
  press: InboxPress,
  button: StoredButton,
  drop: (sqlite: DatabaseSync) => boolean,
): Promise<string> {
  const refuse = (said: string) => new HttpError(409, 'conflict', said)
  try {
    const choice = button.choice === 'once' ? 'once' : 'deny'
    const answered = await decide({ approvalId: button.about, choice }, (sqlite, current, now) => {
      const bot = botOf(sqlite)
      const fresh = buttonOf(sqlite, button.id)
      if (!bot?.person || bot.person.id !== press.userId || !drop(sqlite) || !fresh)
        throw refuse(OVER)
      if (fresh.usedAt !== null) throw refuse(DECIDED)
      if (Date.parse(fresh.endsAt) <= clock()) throw refuse(DECIDED)
      if (!bot.approvals) throw refuse(OFF)
      // Exactly the question that was shown: a word of it changed, and the answer isn't one to it.
      if (current.actionable && askedNow(sqlite, current)?.digest !== fresh.digest)
        throw refuse('The question has changed. Open Score to answer.')
      useButtons(sqlite, fresh, now)
    })
    if (answered.delivery === 'not_pending') return decidedText(answered) ?? TOO_LATE
    // Not known yet what came of it: the message itself says that later.
    if (answered.delivery !== 'none' && answered.delivery !== 'applied')
      return 'Score has your answer.'
    return choice === 'once' ? 'You allowed this.' : 'You didn’t allow this.'
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    // Nothing of the transaction above was kept.
    db.tx(drop)
    // Closed because its rule is Never now: that is said, and not that somebody decided.
    const about = db.read((sqlite) => readApproval(sqlite, button.about, {}))
    if (error.message !== OVER && about?.closedReason === 'rule_never') return decidedText(about)!
    return [OVER, OFF].includes(error.message) || error.message.startsWith('The question')
      ? error.message
      : DECIDED
  }
}
