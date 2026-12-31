import { recordComments } from './review-comments.ts'
import type { DatabaseSync } from 'node:sqlite'
import { ExchangeActionSchema, type ExchangeAction, type MessagePart } from '@score/contract'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import type { MessageRun } from '../message-runs.ts'
import { mentionedOutsiders } from '../not-in-room.ts'
import { parseMessage } from '../parse.ts'
import type { SaidReply } from '../said-reply.ts'
import { actionGroup, redactSettledActions, roomMembers, stageAction, turnById } from './actions.ts'
import { parseScoreAction } from '@score/contract'
import { tellAsker } from './asked-together.ts'
import { answerExchange, route } from './exchange-answers.ts'
import { makeGive } from './give.ts'
import { jobState } from './job-state.ts'
import { leadDecision } from './lead-decision.ts'
import { giveUnreadStepIn } from './step-ins.ts'
import { exchangeRow, updateJob } from './store.ts'
import { hold } from './budget.ts'
import { settleGoalTurn } from '../goals/work/gate.ts'
import { stepOfTurn } from '../goals/work/store.ts'
import { closeIfAnswered } from '../triggers/close-when-answered.ts'

const ActionRowSchema = z.object({
  command_id: z.string(),
  args: z.string().transform((value) => ExchangeActionSchema.parse(JSON.parse(value))),
})

function staged(sqlite: DatabaseSync, turnId: string) {
  return z
    .array(ActionRowSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT command_id, args FROM exchange_actions WHERE turn_id = ? AND state = 'staged' ORDER BY created_at",
        )
        .all(turnId),
    )
}

function describe(action: ExchangeAction, author: string | null): string {
  switch (action.action) {
    case 'handoff':
      return `hand-off to ${action.to}`
    case 'ask':
      return `question to ${action.to}`
    case 'review':
      return `review request to ${action.to}`
    case 'approve':
      return `approval${author ? ` of ${author}'s work` : ''}`
    case 'send_back':
      return `send-back${author ? ` to ${author}` : ''}`
    case 'reply':
      return 'answer'
    case 'extend':
      return `extension by ${action.turns} turns`
    case 'stop_exchange':
      return 'stop'
  }
}

interface Settled {
  drafts: DomainEventDraft[]
  /** Lines Score adds to the agent's message (a dropped action, an ignored block, a mention that handed nothing off). */
  notices: Extract<MessagePart, { kind: 'notice' }>[]
  /** The notice that need not be said once the text of an answer to nobody is shown as the agent's words. */
  unasked?: MessagePart | undefined
}

/**
 * Settles a turn of an exchanges room. `reply` is the authoritative final reply (the answer to a question when no
 * `reply` action marks one), `said` the same with what stands above it when the reply is in several messages;
 * `coding` reads a `score-action` block from `reply` instead of tool calls.
 */
export function settleExchangeTurn(
  sqlite: DatabaseSync,
  mapping: MessageRun,
  messageId: string,
  {
    status,
    reply,
    said = { last: reply, above: '' },
    coding,
  }: { status: string; reply: string; said?: SaidReply; coding: boolean },
  now: string,
): Settled {
  const drafts: DomainEventDraft[] = []
  const notices: Settled['notices'] = []
  let unasked: Settled['unasked']
  const turn = turnById(sqlite, mapping.turn_id)
  const jobId = mapping.job_id
  // The capability ends with the turn.
  sqlite.prepare('UPDATE message_runs SET xtc_hash = NULL WHERE turn_id = ?').run(mapping.turn_id)
  if (!turn || !jobId) return { drafts, notices }
  const me = mapping.agent_id
  // A step of a goal: the goal's runner decides what follows (decision 241).
  const step = stepOfTurn(sqlite, mapping.turn_id)
  if (step) {
    const asked = () => staged(sqlite, mapping.turn_id).map(({ args }) => args)
    const done = settleGoalTurn(
      sqlite,
      step,
      { status, reply: said.last, coding, staged: asked },
      now,
    )
    sqlite
      .prepare("UPDATE exchange_actions SET state = 'applied' WHERE turn_id = ? AND state = 'staged'")
      .run(mapping.turn_id) // prettier-ignore
    redactSettledActions(sqlite, mapping.turn_id)
    if (done.ignored) notices.push({ kind: 'notice', code: 'action_ignored', text: done.ignored })
    const state = jobState(sqlite, jobId, mapping.turn_id)
    return { drafts: [...done.events, ...updateJob(sqlite, jobId, { state }, now)], notices }
  }
  const exchange = mapping.exchange_id ? exchangeRow(sqlite, mapping.exchange_id) : null

  if (coding && status === 'completed') {
    const block = parseScoreAction(reply)
    const wanted =
      block.kind === 'action' ? [block.action] : block.kind === 'asks' ? block.asks : []
    for (const [i, action] of wanted.entries()) {
      const commandId = i === 0 ? 'block' : `block-${i + 1}`
      const receipt = stageAction(sqlite, { turn, commandId, action, channel: 'block' }, now)
      if (receipt.status !== 'refused') continue
      const text = `Score ignored this reply's action: ${receipt.message}`
      notices.push({ kind: 'notice', code: 'action_ignored', text })
      if (action.action === 'reply' && receipt.code === 'not_allowed' && !exchange)
        unasked = notices.at(-1)
    }
    if (block.kind === 'invalid')
      notices.push({ kind: 'notice', code: 'action_ignored', text: block.notice })
  }

  const actions = staged(sqlite, mapping.turn_id)
  // `actions` is read above, so redacting the stored copy as the turn settles can't change what gets applied.
  const settle = (state: 'applied' | 'dropped') => {
    sqlite
      .prepare("UPDATE exchange_actions SET state = ? WHERE turn_id = ? AND state = 'staged'")
      .run(state, mapping.turn_id)
    redactSettledActions(sqlite, mapping.turn_id)
  }
  const { room_id: roomId, turn_id: turnId, agents } = mapping
  const unread = () =>
    giveUnreadStepIn(sqlite, { id: jobId, roomId, agents }, { turnId, agentId: me }, now)?.drafts ??
    []
  const give = makeGive(sqlite, { ...mapping, agentId: me, messageId, jobId }, drafts, now)
  // One of several questions of a turn has ended: its asker goes on once the others have too.
  const tell = () => {
    if (exchange?.kind !== 'ask' || exchange.to_agent_id !== me) return []
    // A turn that never began has no reply stored yet.
    const replied = sqlite.prepare('SELECT 1 FROM messages WHERE id = ?').get(messageId)
    const after = replied ? messageId : mapping.parent_message_id
    return tellAsker(sqlite, exchange.id, { ...mapping, agentId: me, messageId: after }, now)
  }

  // The room lead's turn deciding a budget pause ("Let lead decide").
  const decided = sqlite
    .prepare('SELECT id FROM exchanges WHERE decider_turn_id = ?')
    .get(mapping.turn_id) as { id: string } | undefined
  if (decided) {
    const decision =
      status === 'completed'
        ? actions.find(({ args }) => actionGroup(args.action) === 'decision')?.args
        : undefined
    settle(status === 'completed' ? 'applied' : 'dropped')
    drafts.push(...leadDecision(sqlite, decided.id, me, decision, now))
    if (status === 'completed') drafts.push(...unread())
    drafts.push(
      ...updateJob(sqlite, jobId, { state: jobState(sqlite, jobId, mapping.turn_id) }, now),
    )
    return { drafts, notices }
  }

  // A turn the person stopped (or one in an exchange they stopped) routes nothing, even if it completed first.
  const stopped = mapping.stop_requested_at != null || exchange?.state === 'stopped'
  if (status !== 'completed' || stopped) {
    settle('dropped')
    const why = stopped || status === 'cancelled' || status === 'stopped' ? 'was stopped' : 'failed'
    for (const { args } of actions.filter(({ args }) => actionGroup(args.action) === 'routing'))
      notices.push({
        kind: 'notice',
        code: 'action_not_sent',
        text: `${me}'s ${describe(args, exchange?.from_agent_id ?? null)} was not sent: the turn ${why}.`,
      })
    // Whoever waits on this turn now waits on the person, from either side: try again, give it to someone else, stop. Also
    // when the person stopped this one reply; Stop on the exchange or the job has ended the exchange itself by now.
    if (exchange && !['done', 'stopped'].includes(exchange.state))
      drafts.push(
        ...hold(
          sqlite,
          exchange.id,
          'turn_failed',
          {
            agentId: me,
            input: mapping.input,
            parentMessageId: mapping.parent_message_id,
            chainId: mapping.chain_id,
            fromAgentId: mapping.from_agent_id,
            roomId: mapping.room_id,
            agents: mapping.agents,
            exchangeId: exchange.id,
          },
          now,
          `${me}'s turn ${why}`,
        ),
        ...tell(),
      )
    // Whatever way a turn ends, what the person wrote goes on, unless they stopped it.
    if (why === 'failed') drafts.push(...unread())
    drafts.push(
      ...updateJob(sqlite, jobId, { state: jobState(sqlite, jobId, mapping.turn_id) }, now),
    )
    return { drafts, notices }
  }

  const routing = actions.find(({ args }) => actionGroup(args.action) === 'routing')?.args
  const marked = actions.find(({ args }) => args.action === 'reply')?.args

  // 1. The exchange this turn worked in, from the side of whoever it was opened to.
  if (exchange && exchange.to_agent_id === me && exchange.state === 'live')
    drafts.push(...answerExchange(sqlite, exchange, routing, marked, said, give, now), ...tell())
  else if (
    exchange?.kind === 'review' &&
    exchange.from_agent_id === me &&
    exchange.state === 'waiting_on_agent' &&
    routing?.action !== 'ask' &&
    !(routing?.action === 'review' && routing.to === exchange.to_agent_id)
  )
    drafts.push(
      ...hold(
        sqlite,
        exchange.id,
        'author_stalled',
        null,
        now,
        `${me} didn't send it back for review`,
      ),
    )

  // 2. The routing action, unless it was the verdict handled above; against the exchange as step 1 left it. Only questions
  // come several at a time: they start together.
  const current = exchange ? exchangeRow(sqlite, exchange.id) : null
  let routed: string | null = null
  for (const { args } of actions) {
    if (args.action !== 'handoff' && args.action !== 'ask' && args.action !== 'review') continue
    const from = { me, jobId, turnId: mapping.turn_id, exchange: current }
    const sent = route(sqlite, from, args, give, now)
    drafts.push(...sent.drafts)
    routed = sent.exchangeId
  }
  // Line notes (11.6a): a verdict's notes belong to the review it answered — only when step 1 applied it (a live
  // review opened to this agent); a review request's to the exchange it opened or reopened.
  const where = { jobId, turnId: mapping.turn_id, agentId: me }
  if (
    (routing?.action === 'approve' || routing?.action === 'send_back') &&
    exchange?.kind === 'review' &&
    exchange.to_agent_id === me &&
    exchange.state === 'live'
  )
    recordComments(sqlite, { ...where, exchangeId: exchange.id }, routing, now)
  if (routing?.action === 'review' && routed)
    recordComments(sqlite, { ...where, exchangeId: routed }, routing, now)
  settle('applied')

  // 3. A prose @mention of a teammate hands nothing off in this room: say so, so it isn't mistaken for one.
  if (!routing) {
    const members = roomMembers(sqlite, mapping.room_id).filter((id) => id !== me)
    const mentioned = parseMessage(reply, members).mentions.filter((id) => members.includes(id))
    if (mentioned.length)
      notices.push({
        kind: 'notice',
        code: 'mention_not_handoff',
        text: `Mention, not a hand-off: ${mentioned.map((id) => `@${id}`).join(', ')} wasn't asked to do anything.`,
      })
  }
  // Somebody outside the room, whatever else the turn did.
  notices.push(
    ...mentionedOutsiders(
      sqlite,
      mapping.room_id,
      parseMessage(reply, mapping.agents).mentions.filter((id) => id !== me),
      jobId,
    ),
  )
  // 4. What the person wrote during the last turn of the work: no other turn would read it.
  drafts.push(...unread())
  drafts.push(...updateJob(sqlite, jobId, { state: jobState(sqlite, jobId, mapping.turn_id) }, now))
  // 3.39.0 (decision 187): a trigger that closes its job when the lead has answered.
  drafts.push(...closeIfAnswered(sqlite, jobId, mapping.turn_id, now))
  return { drafts, notices, unasked }
}
