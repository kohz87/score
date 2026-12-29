import { z } from 'zod'
import { mentionsIn } from './mentions.ts'
import { AgentIdSchema } from './types.ts'

// Long work: the goal of a chat and its card (decisions 240 and 257; contract section 34).

export const GOAL_TEXT_MAX = 8000
export const GOAL_LINES_MAX = 20
export const GOAL_LINE_MAX = 300
export const GOAL_ROUNDS_MAX = 999
export const GOAL_AGENTS_MAX = 20
/** Turns that each agent on the card may have in one round, all taken together (decision 257). */
export const GOAL_TURNS_EACH = 2
/** What so many rounds mean at most with so many agents. */
export const goalTurns = (rounds: number, agents: number): number =>
  rounds * GOAL_TURNS_EACH * agents

/** Names and a model may stand in front, as in any message. "/goals" is another word. */
const COMMAND = /^\s*(?:(?:@[\w-]+|\/model\s+\S+)\s+)*\/goal(?=\s|$)/i

/** The words after /goal; null: the message is no /goal. The one reading of it, for the page and for the server. */
export function goalCommand(text: string): string | null {
  const found = COMMAND.exec(text)
  return found && text.slice(found[0].length).trim()
}

/** The names that stand in front of /goal, in small letters: they are asked to work on it too. */
export const goalNames = (text: string): string[] => [
  ...new Set(
    [...(COMMAND.exec(text)?.[0] ?? '').matchAll(/(?<=^|\s)@([\w-]+)/g)].map((found) =>
      found[1]!.toLowerCase(),
    ),
  ),
]

/** Whom a goal's text names. Written as the agent is called, with a capital, it means the same one. */
export const goalMentions = (text: string, known: readonly string[]) =>
  mentionsIn(
    text.replace(/@[\w-]+/g, (name) => name.toLowerCase()),
    new Set(known),
  )

export const GoalScreenSchema = z.enum(['browser', 'desktop'])
export type GoalScreen = z.infer<typeof GoalScreenSchema>

export const GoalEndSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('rounds'), rounds: z.int().min(1).max(GOAL_ROUNDS_MAX) }),
  z.strictObject({ kind: z.literal('time'), at: z.iso.datetime() }),
  z.strictObject({ kind: z.literal('me') }),
])
export type GoalEnd = z.infer<typeof GoalEndSchema>

/** `see`: somebody has to look. `command`: Score runs it, one of those that the server offers. */
export const GoalLineSchema = z.strictObject({
  id: z.string().regex(/^[\w-]{1,40}$/),
  kind: z.enum(['see', 'command']),
  words: z.string().max(GOAL_LINE_MAX),
})
export type GoalLine = z.infer<typeof GoalLineSchema>

/** What the person wrote on the card. An agent named with @ in the text is on the list without standing in `added`. */
export const GoalOrdersSchema = z.strictObject({
  text: z.string().max(GOAL_TEXT_MAX),
  /** Who gets the goal first. */
  starts: AgentIdSchema,
  added: z.array(AgentIdSchema).max(GOAL_AGENTS_MAX),
  screens: z.record(AgentIdSchema, GoalScreenSchema),
  end: GoalEndSchema,
  /** It may end before that, once nothing is left to do. */
  stopEarly: z.boolean(),
  /** Only for programs that report the limit of a plan: go on once it resets. */
  goOnAfterReset: z.boolean(),
  doneWhen: z.array(GoalLineSchema).max(GOAL_LINES_MAX),
  askFirst: z.strictObject({ look: z.boolean(), packages: z.boolean() }),
  /** Files that go along: names of those in the project that Git doesn't know, into the copy; whole paths above it, beside it. */
  bring: z.array(z.string().min(1).max(1024)).max(50).optional(),
  /** Those ticked although there may be a key in them. */
  bringWithKeys: z.array(z.string().min(1).max(1024)).max(50).optional(),
})
export type GoalOrders = z.infer<typeof GoalOrdersSchema>

/**
 * A draft of the card as it was `asked` for, on the card as it is `now`: it changes only what nobody wrote on since. The one
 * rule for it, for the server and for the page that is being written on.
 */
export function onlyUntouched(asked: GoalOrders, draft: GoalOrders, now: GoalOrders): GoalOrders {
  const same = (key: keyof GoalOrders) => JSON.stringify(asked[key]) === JSON.stringify(now[key])
  const fields = Object.keys(draft) as (keyof GoalOrders)[]
  return { ...now, ...Object.fromEntries(fields.filter(same).map((key) => [key, draft[key]])) }
}

export const GoalStateSchema = z.enum(['filling', 'waiting', 'running', 'paused', 'ended'])
export type GoalState = z.infer<typeof GoalStateSchema>
/**
 * `you`: the person pressed Stop. `brake`: the same agents three times with nothing new. `asks`: an agent's question, and nothing
 * else. `step`: an agent's turn failed. `problem`: something has to be put right first; the note says what.
 */
export const GoalPauseReasonSchema = z.enum([
  ...(['you', 'brake', 'limit', 'restart', 'asks', 'step', 'problem'] as const),
])
export type GoalPauseReason = z.infer<typeof GoalPauseReasonSchema>
export const GoalOutcomeSchema = z.enum(['met', 'not_met', 'discarded'])
export type GoalOutcome = z.infer<typeof GoalOutcomeSchema>

export const GoalAgentSchema = z.object({
  agentId: AgentIdSchema,
  name: z.string(),
  starts: z.boolean(),
  /** With @ in the text. */
  named: z.boolean(),
  screen: GoalScreenSchema.nullable(),
})
export type GoalAgent = z.infer<typeof GoalAgentSchema>

/** `says`: an agent says so of its own work, which is no tick. `stale`: it held for an earlier state of the files. */
export const GoalLineStateSchema = z.enum(['met', 'not_met', 'says', 'stale', 'unchecked'])
export type GoalLineState = z.infer<typeof GoalLineStateSchema>
export const GoalLineViewSchema = GoalLineSchema.extend({
  state: GoalLineStateSchema,
  /** Who looked; null: Score ran the command, or nobody looked yet. */
  by: z.string().nullable(),
  round: z.int().positive().nullable(),
  /** What was found, in a few words. */
  note: z.string().nullable(),
})
export type GoalLineView = z.infer<typeof GoalLineViewSchema>

export const GoalPartStateSchema = z.enum(['waits', 'working', 'done', 'failed', 'stopped'])
export type GoalPartState = z.infer<typeof GoalPartStateSchema>
/** One part of the round's work: who has it, and from whom. */
export const GoalPartSchema = z.object({
  id: z.string(),
  /** The part it was given from; null: the first one of the round. */
  parentId: z.string().nullable(),
  agentId: AgentIdSchema,
  name: z.string(),
  /** A sub-agent of the agent's own, not another agent of the list. */
  own: z.boolean(),
  words: z.string(),
  state: GoalPartStateSchema,
  waitsFor: z.string().nullable(),
  /** The chat in which it works; null: there is none to open. */
  chat: z.object({ roomId: z.string(), jobId: z.string().nullable() }).nullable(),
})
export type GoalPart = z.infer<typeof GoalPartSchema>

export const GoalViewSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  jobId: z.string(),
  messageId: z.string(),
  /** Changes with every change of the card. Whoever saves or starts sends the one they read. */
  version: z.int().positive(),
  state: GoalStateSchema,
  orders: GoalOrdersSchema,
  /** The card was changed since the round began: the change holds from the next one. */
  changed: z.boolean(),
  agents: z.array(GoalAgentSchema),
  /** Names with @ in the text that no agent who can work on a goal has. */
  unknown: z.array(z.string()),
  /** 0: no round has begun. */
  round: z.int().nonnegative(),
  /** What the lines and the end say of the round that runs, not of a change that waits. */
  end: GoalEndSchema,
  lines: z.array(GoalLineViewSchema),
  parts: z.array(GoalPartSchema),
  startedAt: z.iso.datetime().nullable(),
  paused: z
    .object({ reason: GoalPauseReasonSchema, note: z.string().nullable(), at: z.iso.datetime() })
    .nullable(),
  ended: z
    .object({ outcome: GoalOutcomeSchema, note: z.string().nullable(), at: z.iso.datetime() })
    .nullable(),
  /** Of a goal in a room (decision 257); null: the goal of a one-to-one chat. */
  room: z
    .object({
      name: z.string(),
      /** Who is in it now. Anybody else on the card works for this goal only. */
      members: z.array(AgentIdSchema),
      /** Names of the members that can’t work on a goal. */
      cannot: z.array(z.string()),
      /** Where it works when this agent starts. `owner`: whose own folder it is; null: the room’s. */
      folders: z.record(
        AgentIdSchema,
        z.object({ path: z.string(), owner: z.string().nullable() }),
      ),
      /** The agent who started has left, so the goal is paused until the person lets another one take over. */
      left: z
        .object({ agentId: AgentIdSchema, name: z.string(), from: z.enum(['room', 'team']) })
        .nullable(),
    })
    .nullable()
    .optional(),
  offers: z.object({
    /** Every agent that can work on a goal. */
    agents: z.array(z.object({ agentId: AgentIdSchema, name: z.string(), label: z.string() })),
    commands: z.array(z.string()),
    /** The project's folder whose list these are; null: the agent that starts has none here. */
    commandsIn: z.string().nullable(),
    screens: z.record(AgentIdSchema, z.array(GoalScreenSchema)),
    /** One of the agents reports the limit of its plan. */
    limit: z.boolean(),
    draft: z.boolean(),
    /** Why this Score can't start long work; null: it can. */
    noStart: z.string().nullable(),
  }),
})
export type GoalView = z.infer<typeof GoalViewSchema>

export const GoalResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  goal: GoalViewSchema,
})
export type GoalResponse = z.infer<typeof GoalResponseSchema>
/** The open goal of a chat, or none. */
export const OpenGoalResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  goal: GoalViewSchema.nullable(),
  /** The newest one that was started here, also when it is over: what it changed can still be read. */
  last: z.string().nullable().default(null),
})
export type OpenGoalResponse = z.infer<typeof OpenGoalResponseSchema>

/** A goal that was started and hasn't ended, as the bell and an agent's page need it. */
export const StartedGoalSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  jobId: z.string(),
  /** Whose own chat it stands in; in a room, who starts. */
  agentId: AgentIdSchema,
  name: z.string(),
  /** The name of its room; null: a one-to-one chat. */
  room: z.string().nullable().optional(),
  /** The first line of its text. */
  text: z.string(),
  state: z.enum(['waiting', 'running', 'paused']),
  paused: GoalViewSchema.shape.paused,
})
export type StartedGoal = z.infer<typeof StartedGoalSchema>
export const StartedGoalsResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  goals: z.array(StartedGoalSchema),
})
export type StartedGoalsResponse = z.infer<typeof StartedGoalsResponseSchema>

export const PutGoalRequestSchema = z.strictObject({
  version: z.int().positive(),
  orders: GoalOrdersSchema,
})
export type PutGoalRequest = z.infer<typeof PutGoalRequestSchema>
/** Start and "Draft it for me": of the card as it was read. */
export const GoalVersionRequestSchema = z.strictObject({ version: z.int().positive() })
export type GoalVersionRequest = z.infer<typeof GoalVersionRequestSchema>

/** An agent on the card takes over from the one who started and has left (decision 257). */
export const GoalTakeOverRequestSchema = z.strictObject({ agentId: AgentIdSchema })
export type GoalTakeOverRequest = z.infer<typeof GoalTakeOverRequestSchema>

/** Something of a goal changed; whoever shows it reads it again. */
export const GoalChangedSchema = z.strictObject({
  id: z.string(),
  roomId: z.string(),
  jobId: z.string(),
})
export type GoalChanged = z.infer<typeof GoalChangedSchema>
