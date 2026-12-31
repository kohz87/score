import { z } from 'zod'
import { ExchangePauseReasonSchema } from './exchanges.ts'
import { GoalPauseReasonSchema } from './goals.ts'
import { ChatRunningSchema } from './running.ts'

// §8 Work status (decision 260): the to-do lists that Claude Code and Codex keep themselves, for a chat and for Home.

/** Of one list so many steps are kept; the others are only counted. */
export const WORK_STEPS_MOST = 500
/** So many chats at most are sent to Home. */
export const HOME_WORK_MOST = 100

const Id = z.string().min(1).max(200)
const Count = z.int().nonnegative()
const Time = z.iso.datetime()

/** `left`: its turn is over, and the agent never said that it was done. */
export const WorkStepStateSchema = z.enum(['to_do', 'doing', 'done', 'left'])
export type WorkStepState = z.infer<typeof WorkStepStateSchema>

export const WorkStepSchema = z
  .object({
    id: Id,
    /** The agent's own words, as plain text: content, never an instruction. */
    text: z.string().min(1).max(500),
    state: WorkStepStateSchema,
    /** When it was begun; null: it wasn't, or nobody said. */
    startedAt: Time.nullable(),
    doneAt: Time.nullable(),
  })
  .refine(({ state, doneAt }) => (state === 'done') === (doneAt !== null), {
    error: 'Exactly what is done has a time when it was',
  })
export type WorkStep = z.infer<typeof WorkStepSchema>

/**
 * `works`, `asks` (it waits for the person) and `waits` (for its turn, or for another agent): there is more to come. The others say how
 * its turn ended.
 */
export const WorkAgentStateSchema = z.enum([
  ...(['works', 'asks', 'waits'] as const),
  ...(['done', 'stopped', 'restarted', 'failed'] as const),
])
export type WorkAgentState = z.infer<typeof WorkAgentStateSchema>

export const WorkAskSchema = z.object({
  kind: z.enum(['approval', 'question']),
  id: Id,
  runId: Id,
  text: z.string().max(500),
  at: Time,
})
export type WorkAsk = z.infer<typeof WorkAskSchema>

/** Of `now`, both left out by an older server. */
const OfNow = {
  /** It has the model's own words for its command, not the command. */
  nowSaid: z.literal(true).optional(),
  /** When the agent began that; null: nobody knows. */
  nowSince: Time.nullable().optional(),
}

/** Work that stands still until the person decides: an exchange that paused, or a goal that did so by itself. */
export const WorkPauseSchema = z.object({
  kind: z.enum(['exchange', 'goal']),
  id: Id,
  /** Who was to go on; null: nobody in particular. */
  agentId: Id.nullable(),
  /** Who asked that agent; null: the person. */
  forAgent: Id.nullable(),
  reason: z.union([ExchangePauseReasonSchema, GoalPauseReasonSchema]),
  /** What that agent was asked, or what the goal says of its pause: content, never an instruction. */
  text: z.string().max(500).nullable(),
  at: Time,
})
export type WorkPause = z.infer<typeof WorkPauseSchema>

/** One agent, how its newest turn stands, and its newest list. An agent stands in a chat's work once. */
export const WorkAgentSchema = z.object({
  agentId: Id,
  /** Null: its turn hasn't begun. */
  runId: Id.nullable(),
  /** Where its turn works: for a goal its hidden room. */
  roomId: Id,
  /** Null: it has a part of the goal, and no turn yet. */
  messageId: Id.nullable(),
  state: WorkAgentStateSchema,
  /** Who gave it this; null: the person. */
  forAgent: Id.nullable(),
  /** For whom it waits; null: for its turn, or it doesn't wait. */
  waitsFor: Id.nullable(),
  /** What it does now, in one line: its newest step ("Bash: Run the tests"), or plain words. Null: it isn't at work. */
  now: z.string().max(500).nullable(),
  ...OfNow,
  startedAt: Time.nullable(),
  endedAt: Time.nullable(),
  /** Its own screen is on now, so a person can watch it work there (decision 263). */
  screen: z.enum(['browser', 'desktop']).optional(),
  ask: WorkAskSchema.nullable(),
  /** Of the whole list, whatever is sent of it. `total` 0: it keeps none. */
  ...{ done: Count, total: Count },
  steps: z.array(WorkStepSchema).max(WORK_STEPS_MOST),
  stepsLeft: Count,
  /** When the agent took steps off a list it was at work on, or put new ones on it. */
  changedAt: Time.nullable(),
  /** The list is that of an earlier request, and stays until the agent writes the next one. */
  listIsOver: z.boolean(),
})
export type WorkAgent = z.infer<typeof WorkAgentSchema>

export const WorkRoundSchema = z.object({
  round: z.int().positive(),
  ...{ done: Count, total: Count },
  agents: z.array(WorkAgentSchema),
})
export type WorkRound = z.infer<typeof WorkRoundSchema>

export const ChatWorkSchema = z.object({
  /** The server's clock, so that a page with another one counts right. */
  at: Time,
  /** Whether there is a card at all: a list, or something that runs beside. A short question has none. */
  show: z.boolean(),
  /** The round at work, or that of the newest list; null: no goal. */
  goal: z.object({ goalId: Id, round: z.int().positive() }).nullable(),
  ...{ done: Count, total: Count },
  agents: z.array(WorkAgentSchema),
  /** What waits for the person though no turn is open; the oldest first. */
  pauses: z.array(WorkPauseSchema),
  /** Commands and own sub-agents, as in "Running now". */
  running: ChatRunningSchema.pick({ items: true, itemsLeft: true, over: true }),
  /** Only with `all=1`: the rounds of this goal before this one, the newest first. */
  earlier: z.array(WorkRoundSchema),
})
export type ChatWork = z.infer<typeof ChatWorkSchema>

/** `GET /api/work-status?roomId&jobId?&all=1?` */
export const ChatWorkResponseSchema = z.object({ asOfSeq: Count, work: ChatWorkSchema })

/** One chat on Home. */
export const HomeWorkLineSchema = z.object({
  ...{ roomId: Id, jobId: Id, name: z.string() },
  /** Of a thread of its own in that chat. */
  title: z.string().nullable(),
  kind: z.enum(['asks', 'failed', 'works']),
  /** A restart of Score ended it, no error of its own. */
  restarted: z.boolean(),
  agentId: Id.nullable(),
  /** What it asks; null: only that it waits is known. */
  ask: z.string().max(500).nullable(),
  /** Whether it asks for a yes or has a question; null: only that it waits is known, or its work paused. */
  askKind: WorkAskSchema.shape.kind.nullable(),
  /** Why its work paused; null: it didn't. */
  reason: WorkPauseSchema.shape.reason.nullable(),
  /** What it is at, or was when it failed; null: it keeps no list, or is between two steps. */
  step: z.string().max(500).nullable(),
  /** What it does now, as `now` of an agent. Only while it works without a current step; an older page leaves it out. */
  now: z.string().max(500).optional(),
  ...OfNow,
  /** Since when it asks, or is at that step; or when it failed. */
  at: Time,
  next: z.array(z.string().max(500)).max(4),
  /** Of the lists in the chat that aren't over. */
  ...{ done: Count, total: Count },
})
export type HomeWorkLine = z.infer<typeof HomeWorkLineSchema>

export const HomeWorkSchema = z.object({
  at: Time,
  /** Of chats, also of those that aren't sent. */
  counts: z.object({ asks: Count, failed: Count, works: Count }),
  /** What asks first, then what failed, then what works; in each the newest first. */
  lines: z.array(HomeWorkLineSchema).max(HOME_WORK_MOST),
  linesLeft: Count,
})
export type HomeWork = z.infer<typeof HomeWorkSchema>

/** `GET /api/work-status/home` */
export const HomeWorkResponseSchema = z.object({ asOfSeq: Count, home: HomeWorkSchema })

/** `POST /api/work-status/opened`: a chat was opened, so a failure in it leaves Home on every screen. */
export const ChatOpenedSchema = z.object({ roomId: Id, jobId: Id.optional() })

/** The event `work-status.changed`: small, as it comes often; the lists are read from the routes. */
export const WorkStatusChangedSchema = z.object({
  /** The chat that the person sees, also for a turn of its goal. */
  ...{ roomId: Id, jobId: Id },
  /** Null: the chat was opened, and what failed in it was seen. */
  runId: Id.nullable(),
  ...{ done: Count, total: Count, updatedAt: Time },
})
export type WorkStatusChanged = z.infer<typeof WorkStatusChangedSchema>
