import type { StreamEvent } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { repliesTo } from '../../src/code/replies.ts'
import { liveMessages, messageRead } from '../../src/domain/live-messages.ts'
import { noteSent, sentFromHome } from '../../src/domain/main-agent/sent.ts'
import {
  appendRunMessage,
  completeRunMessage,
  liveActivityDraft,
} from '../../src/domain/message-runs.ts'
import { LEFT_OUT } from '../../src/domain/said-reply.ts'
import { messagePlace } from '../../src/domain/run-place.ts'
import { keepResult, readResult } from '../../src/domain/step-results.ts'
import { summaryOf } from '../../src/domain/triggers/report-back.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { messageView } from '../../src/phone/api/views.ts'
import { openReplies, type Replies } from '../helpers/reply-below.ts'

// Whoever takes "the answer" of a turn, or holds the id of an older part of it, gets the right thing (docs/bugs/v2.md, NEW RB-1).

let at: Replies
beforeEach(async () => {
  at = await openReplies()
})
afterEach(() => at.close())

/** One question in the middle: a text and an open step before it, a text after it, and the step ends then. */
async function parted(above = 'Above.\n\n') {
  const turn = await at.turn()
  const { runId, turnId } = turn
  const text = (words: string) =>
    at.write((sqlite, now) => appendRunMessage(sqlite, runId, words, now, { whole: true }))
  text(above)
  at.write((sqlite) => [...turn.tool(sqlite, 1, 'pnpm test'), ...liveActivityDraft(sqlite, runId)])
  await turn.ask('And the date?')
  const [question] = at.read((sqlite) => liveMessages(sqlite, turnId))
  const events = at.write((sqlite, now) => messageRead(sqlite, turnId, question!, now))
  text('Below.\n\n')
  at.write((sqlite) => {
    turn.endTools(sqlite)
    keepResult(sqlite, runId, 1, 'x'.repeat(4000))
    return liveActivityDraft(sqlite, runId)
  })
  const [first, over, asked, below] = at.chat()
  return { ...turn, events, first: first!, above: over!, asked: asked!, below: below! }
}
const finish = (runId: string) =>
  at.write((sqlite, now) => {
    sqlite.prepare("UPDATE runs SET status = 'completed', ended_at = ?").run(now)
    return completeRunMessage(sqlite, runId, now, { output: 'Below.', reply: 'Below.' })
  })

test('the answer of a turn is all its parts; of a question in the middle, what follows it', async () => {
  const { runId, first, asked, below } = await parted()
  at.write((sqlite, now) => {
    noteSent(sqlite, first.id, 'coder', now)
    noteSent(sqlite, asked.id, 'coder', now)
    return []
  })
  finish(runId)
  expect(at.read((sqlite) => repliesTo(sqlite, first.id, 'coder'))).toMatchObject([
    { messageId: below.id, state: 'answered', text: 'Above.\n\nBelow.' },
  ])
  expect(at.read(sentFromHome).map(({ answer }) => answer)).toEqual([
    'Above.\n\n\n\nBelow.\n\n',
    'Below.\n\n',
  ])
})

test('a place with little room gets the end of the answer, whole, and says that the start is missing', async () => {
  const { runId, first, below } = await parted(`The very start. ${'A long tale. '.repeat(400)}\n\n`)
  finish(runId)
  const [reply] = at.read((sqlite) => repliesTo(sqlite, first.id, 'coder'))
  const summary = at.read((sqlite) => summaryOf(sqlite, below.jobId!))
  for (const [told, most] of [
    [reply!.short, 2_000],
    [summary, 4_000],
  ] as const) {
    expect(told.startsWith(LEFT_OUT)).toBe(true)
    expect(told.trimEnd().endsWith('tale.\n\nBelow.')).toBe(true)
    expect(told.length).toBeLessThanOrEqual(most)
    expect(told.length).toBeGreaterThan(most - 100)
  }
  expect(reply!.text).toContain('The very start.')
})

test('a step above ends there, its whole result can be opened, and its files are looked for where the turn works', async () => {
  const { above, below } = await parted()
  expect(above.parts).toMatchObject([{ kind: 'tool', status: 'ok' }, { kind: 'text' }])
  expect(below.parts).toMatchObject([{ kind: 'text' }])
  at.read((sqlite) => {
    expect(readResult(sqlite, above.roomId, above.id, 1)).toContain('xxx')
    expect(messagePlace(sqlite, 'coder', above.id)).toEqual(messagePlace(sqlite, 'coder', below.id))
    expect(messagePlace(sqlite, 'coder', above.id)).not.toHaveProperty('unknown')
  })
})

test('the phone: no notification while the agent is still at it, and a line under the part above', async () => {
  const { runId, events, above, below } = await parted()
  const told = (drafts: typeof events) =>
    drafts.flatMap((draft) => {
      const event = { ...draft, seq: 1, ts: new Date().toISOString() } as unknown as StreamEvent
      const settings = {
        waits: true,
        done: true,
        messages: true,
        details: true,
        quiet: { on: false },
      }
      const notice = at.read((sqlite) =>
        noticeOf(sqlite, event, () => settings as never, Date.now()),
      )
      return notice ? [notice.id] : []
    })
  expect(told(events)).toEqual([])
  expect(told(finish(runId))).toEqual([`message:${below.id}`])
  const shown = { filesIn: () => ({ files: [], inScore: 0 }) }
  expect(messageView(above, shown).parts.at(-1)).toEqual({ kind: 'other', text: 'Goes on below.' })
  expect(JSON.stringify(messageView(below, shown))).not.toContain('Goes on')
})
