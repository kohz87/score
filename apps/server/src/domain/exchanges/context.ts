import { subagentRule } from '../subagents.ts'
import type { DatabaseSync } from 'node:sqlite'
import { XTC_CAPABILITY_PLACEHOLDER, type Message } from '@score/contract'
import { redact, redactBounded } from '../../redact.ts'
import type { MessageRun } from '../message-runs.ts'
import { ANSWERS, instructionOf, messagesOf } from '../turn-messages.ts'
import { agentText, picturesSaid } from '../message-text.ts'
import { earlierPictures } from '../turn-pictures.ts'
import { HAS_GOAL, HAS_SUMMARY } from '../message-reads.ts'
import { messageFromRow } from '../rooms.ts'
import { isLaterPart } from '../reply-parts.ts'
import { summaryContext } from '../room-summaries.ts'
import { guestOf, OF_THIS_GOAL } from '../goals/work/guest.ts'
import { answersQuestion, routesWork } from './actions.ts'
import { crossContext } from './sharing.ts'
import { missedByLastTurn } from './step-ins.ts'
import { exchangeRow, jobRow } from './store.ts'
import { turnsLine } from './turn-limits.ts'
import { whoIsHere } from './who-is-here.ts'

// What an agent's turn in an exchanges room is given (docs/briefs/11.0-bold.md §5): a short Score preamble (the job,
// its role in this exchange, how to act, the capability), this job's messages since its last turn in the job, then
// the instruction for this turn. Never other jobs' messages, one-to-ones or older rooms. Frozen once at admission.
// Pins and references (§5 items 3–4) join when 11.2 adds them.

const CONTEXT_BYTES = 8192
const FRESH_TAIL = 10
/** Messages left out are counted up to this many. */
const LEFT_OUT_MAX = 1000

const speaker = (message: ReturnType<typeof messageFromRow>) =>
  message.author.kind === 'you' ? 'you' : message.author.agentId
const textOf = (message: ReturnType<typeof messageFromRow>) => redact(agentText(message.parts))

function role(sqlite: DatabaseSync, turn: MessageRun): string {
  const exchange = turn.exchange_id ? exchangeRow(sqlite, turn.exchange_id) : null
  const me = turn.agent_id
  if (!exchange) {
    const deciding = sqlite
      .prepare('SELECT id FROM exchanges WHERE decider_turn_id = ?')
      .get(turn.turn_id)
    return deciding
      ? 'The person asked you, as the lead, to decide on a paused exchange (below).'
      : 'The person asked you directly.'
  }
  const other = exchange.to_agent_id === me ? exchange.from_agent_id : exchange.to_agent_id
  if (exchange.kind === 'review' && exchange.to_agent_id === me)
    return `You are reviewing ${other}'s work (round ${exchange.round}). End with an approval or a send-back.`
  if (exchange.kind === 'review') return `${other} reviewed your work (round ${exchange.round}).`
  if (exchange.kind === 'ask' && exchange.to_agent_id === me)
    return `${other} asked you a question or for a piece of work. Your reply is the answer; it goes back to ${other}.`
  if (exchange.kind === 'ask') return `${other} answered your question.`
  return `${other} handed this work to you.`
}

/** When to ask several at once and when one after the other, for tools and block alike. */
const SEVERAL =
  'They work at the same time, and you get one turn with all their answers. You choose: several at once when the parts don’t wait for each other, each with its own files; one after the other when a part needs another’s result or changes the same files (ask one, then the next in the turn you get with the answer). If the person said which, do that.'

/** `reply`: the turn has a question to answer. Score's own agents are offered that tool only then, and told of it only then. */
function howToAct(coding: boolean, inProcess: boolean, reply: boolean): string {
  const actions =
    'handoff {to, note} (pass the work on), ask {to, question} (the answer comes back to you), review {to, note} ' +
    '(when you have the work), approve {note} / send_back {note} (when you review)' +
    `${reply ? ', reply {text} (marks your answer)' : ''}; ` +
    'review, approve and send_back may add comments: up to 20 {path, line, text} notes pinned to lines of changed files'
  const mention = 'Writing @name only mentions someone; it does not hand anything off.'
  if (coding)
    return [
      `To route the work, end your final reply with exactly one fenced score-action block holding one JSON action: ${actions}.`,
      'Example:\n```score-action\n{"action":"review","to":"reviewer","note":"Ready for a look."}\n```',
      `To ask several agents at once, make it a list of ask actions: [{"action":"ask", …}, {"action":"ask", …}]. ${SEVERAL}`,
      'Asked to decide on a paused exchange, use extend {turns, note} or stop_exchange {note} the same way.',
      `No block = no action. ${mention}`,
    ].join('\n')
  const tools = reply
    ? 'score_approve, score_send_back or score_reply'
    : 'score_approve or score_send_back'
  return [
    `To route the work, call one Score tool before your turn ends: score_handoff, score_ask, score_review, ${tools} (${actions}). It takes effect when your turn ends, one routing action per turn, but score_ask may be called for several agents. ${SEVERAL} Asked to decide on a paused exchange, use score_extend or score_stop_exchange.`,
    // Tools that run inside Score know the turn they are called from.
    !inProcess
      ? `Pass this capability exactly: ${XTC_CAPABILITY_PLACEHOLDER}. Never write it anywhere else.`
      : '',
    mention,
    'What you write is read as it stands, like a message in a chat. Talk to the others and the person; leave out tools, turns and when a message goes out.',
  ]
    .filter(Boolean)
    .join('\n')
}

/** Lines given newest first, kept while they fit, returned oldest first. No line after the last that fits is read. */
function fit(newestFirst: Iterable<string>): string[] {
  const kept: string[] = []
  let size = 0
  for (const line of newestFirst) {
    const bounded = redactBounded(line, CONTEXT_BYTES)
    if (size + bounded.length > CONTEXT_BYTES && kept.length) break
    kept.unshift(bounded)
    size += bounded.length + 1
  }
  return kept
}

const leftOut = (kept: string[], dropped: number, more = false) =>
  dropped > 0
    ? [`(${more ? 'more than ' : ''}${dropped} earlier messages left out)`, ...kept]
    : kept

type SaysPictures = (parts: Message['parts']) => string
const lineOf = (message: Message, pictures: SaysPictures) =>
  `${speaker(message)}: ${textOf(message)}${pictures(message.parts)}`

function* lines(rows: Iterable<unknown>, pictures: SaysPictures): Generator<string> {
  for (const row of rows) yield lineOf(messageFromRow(row), pictures)
}

/**
 * The end of this agent's last finished turn in the job: its newest reply among its last few turns. A turn of Score's own
 * runtime that ended without a reply doesn't count: its transcript leaves that turn out, so the messages it was given are told
 * again. Hermes and the coding programs keep them in their session. A reply that went on further down counts from where it began.
 */
export function lastReply(sqlite: DatabaseSync, turn: MessageRun, jobId: string) {
  const last = sqlite
    .prepare(
      `SELECT m.created_at, m.id, t.turn_id FROM (
         SELECT message_id, turn_id FROM message_runs INDEXED BY message_runs_job
         WHERE job_id = ? AND agent_id = ? AND turn_id != ? AND state = 'completed' AND purpose IS NULL
           AND NOT EXISTS (SELECT 1 FROM runs
                           WHERE id = message_runs.run_id AND runtime = 'score' AND output IS NULL)
         ORDER BY rowid DESC LIMIT 20) t JOIN messages m ON m.id = t.message_id
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
    )
    .get(jobId, turn.agent_id, turn.turn_id) as LastReply | undefined
  if (!last || !isLaterPart(sqlite, last.id)) return last
  // Its first message, also when nothing was in it and it went.
  const first = sqlite
    .prepare('SELECT created_at, id FROM messages WHERE id = ?')
    .get(`reply:${last.turn_id}`) as Omit<LastReply, 'turn_id'> | undefined
  return first ? { ...first, turn_id: last.turn_id } : last
}
interface LastReply {
  created_at: string
  id: string
  turn_id: string
}

/** What stands between the parts of a turn's reply and is known to its agent: those parts, and the messages it read meanwhile. */
const knownFrom = (sqlite: DatabaseSync, turnId: string): string[] =>
  sqlite
    .prepare(
      `SELECT message_id AS id FROM reply_parts WHERE turn_id = ?1
       UNION SELECT message_id FROM turn_messages WHERE turn_id = ?1 AND EXISTS (SELECT 1 FROM reply_parts WHERE turn_id = ?1)`,
    )
    .all(turnId)
    .map((row) => String(row['id']))

/**
 * The job's messages since this agent's last turn in the job, or a fresh session's view of it: the newest that fit.
 * Only those are read, not the whole conversation. `pictures`: what is said of a message with pictures.
 */
function jobMessages(
  sqlite: DatabaseSync,
  turn: MessageRun,
  jobId: string,
  { pictures, fresh }: { pictures: SaysPictures; fresh: boolean },
): string[] {
  const last = fresh ? undefined : lastReply(sqlite, turn, jobId)
  const guest = guestOf(sqlite, turn)
  // A turn the person started carries their message as its instruction; a hand-over keeps the other agent's reply.
  const repeated = [
    ...(turn.hop === 0 ? messagesOf(sqlite, turn) : []),
    ...(last ? knownFrom(sqlite, last.turn_id) : []),
  ]
  // `+`: read along the job's own index, so another job's messages in the room are never gone through.
  const visible = `+room_id = ? AND job_id = ? AND deleted_at IS NULL AND streaming = 0
    AND id NOT IN (SELECT value FROM json_each(?)) AND NOT (${HAS_SUMMARY}) AND NOT ${HAS_GOAL} AND NOT EXISTS (SELECT 1 FROM message_runs q WHERE q.job_id = messages.job_id AND q.state = 'pending'
      AND q.agent_id = ? AND q.hop = 0 AND q.turn_id != ? AND ${ANSWERS('q', 'messages.id')}) AND ${OF_THIS_GOAL}`
  // Nor a message that waits as a turn of its own for this agent: it would do the same twice.
  const args = [
    ...[turn.room_id, jobId, JSON.stringify(repeated), turn.agent_id, turn.turn_id],
    ...[guest, guest, guest],
  ]
  const NEWEST = 'ORDER BY created_at DESC, id DESC'
  if (last) {
    const missed = missedByLastTurn(sqlite, jobId, last.turn_id)
    const since = missed
      ? `FROM messages WHERE ${visible} AND created_at >= ?
           AND ((created_at, id) > (?, ?) OR id IN (SELECT value FROM json_each(?)))`
      : `FROM messages WHERE ${visible} AND (created_at, id) > (?, ?)`
    const sinceArgs = [
      ...args,
      ...(missed ? [missed.from] : []),
      ...[last.created_at, last.id],
      ...(missed ? [JSON.stringify(missed.ids)] : []),
    ]
    const kept = fit(
      lines(sqlite.prepare(`SELECT * ${since} ${NEWEST}`).iterate(...sinceArgs), pictures),
    )
    const { n } = sqlite
      .prepare(`SELECT count(*) AS n FROM (SELECT 1 ${since} LIMIT ?)`)
      .get(...sinceArgs, kept.length + LEFT_OUT_MAX + 1) as { n: number }
    const dropped = n - kept.length
    return leftOut(kept, Math.min(dropped, LEFT_OUT_MAX), dropped > LEFT_OUT_MAX)
  }
  // A fresh session in this job: its summary when there is a usable one, else its first message and the latest ones.
  // One of the whole chat says too much to a guest.
  const summarised =
    guest === null ? summaryContext(sqlite, turn.room_id, jobId, ...repeated) : null
  if (summarised) return fit([summarised])
  const newest = sqlite
    .prepare(`SELECT * FROM messages WHERE ${visible} ${NEWEST} LIMIT ?`)
    .all(...args, FRESH_TAIL + 2)
  if (newest.length > FRESH_TAIL + 1)
    newest.splice(
      FRESH_TAIL,
      2,
      sqlite
        .prepare(`SELECT * FROM messages WHERE ${visible} ORDER BY created_at, id LIMIT 1`)
        .get(...args)!,
    )
  const kept = fit(lines(newest, pictures))
  return leftOut(kept, newest.length - kept.length)
}

/**
 * The admission input of a turn in an exchanges room. A Hermes agent acts through the bridge tools, so its input
 * carries the placeholder of a capability that the dispatcher fills in; `coding`: the agent acts with a block.
 * `inProcess`: the agent calls the same tools inside Score, with no capability at all.
 * `actions: false`: an agent that can only answer is told nothing about routing work or subagents.
 * `fresh`: its session is gone, so it is given the job as if it had never worked in it.
 */
export function jobRunInput(
  sqlite: DatabaseSync,
  turn: MessageRun,
  {
    coding,
    actions = true,
    inProcess = false,
    fresh = false,
  }: { coding: boolean; actions?: boolean; inProcess?: boolean; fresh?: boolean },
): string {
  const job = turn.job_id ? jobRow(sqlite, turn.job_id) : null
  if (!job) return turn.input
  const room = sqlite.prepare('SELECT name FROM rooms WHERE id = ?').get(turn.room_id) as {
    name: string
  }
  const preamble = [
    `[Score] You are ${turn.agent_id}, working on the job "${redact(job.title)}" in ${redact(room.name)}.`,
    whoIsHere(sqlite, turn.room_id, turn.agent_id),
    role(sqlite, turn),
    turnsLine(sqlite, turn.exchange_id),
    // Nothing about it where there is nobody to hand anything to, as in a one-to-one chat.
    actions &&
      routesWork(sqlite, turn) &&
      howToAct(coding, inProcess, !inProcess || answersQuestion(sqlite, turn)),
    // Score's own agents have it in their system text, in every chat.
    actions && !inProcess ? subagentRule(sqlite, turn.agent_id, job.id) : '',
  ]
    .filter(Boolean)
    .join('\n')
  const pictures = coding ? earlierPictures(sqlite, turn) : inProcess ? picturesSaid : () => ''
  const messages = jobMessages(sqlite, turn, job.id, { pictures, fresh })
  // Nor what was pinned there, which is of any goal.
  const cross =
    guestOf(sqlite, turn) === null
      ? crossContext(sqlite, turn.room_id, ...messagesOf(sqlite, turn))
      : null
  return [
    preamble,
    ...(cross ? ['', cross] : []),
    ...(messages.length ? ['', 'In this job since your last turn:', ...messages] : []),
    '',
    instructionOf(sqlite, turn),
  ].join('\n')
}
