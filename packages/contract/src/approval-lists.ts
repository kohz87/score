import { z } from 'zod'

// One card for several calls of a connector's tool, and what a connector's server asks itself (RT.R3-31, contract section 24.6).

/** The most calls that "the next ones like it" can cover. The card names the number. */
export const NEXT_ONES_MAX = 25

/** The value of a yes for this one time, as Google names it. No other answer is ever given again without the person. */
const ONCE = 'ALLOW_ONCE'

const OptionSchema = z.object({
  value: z.string(),
  /** The server's word for it, as plain text. */
  label: z.string().min(1),
  /** It also covers what comes later. Never drawn first. */
  always: z.boolean(),
})
export type ServerOption = z.infer<typeof OptionSchema>

/** One field of a server's question. `label` is the server's own word. */
export const ServerFieldSchema = z.discriminatedUnion('kind', [
  z.object({
    ...{ kind: z.literal('choice'), key: z.string(), label: z.string(), required: z.boolean() },
    options: z.array(OptionSchema).min(1),
  }),
  z.object({
    ...{ kind: z.literal('yes_no'), key: z.string(), label: z.string(), required: z.boolean() },
  }),
  z.object({
    ...{ kind: z.literal('text'), key: z.string(), label: z.string(), required: z.boolean() },
    min: z.int().nonnegative(),
    max: z.int().positive(),
  }),
  z.object({
    ...{ kind: z.literal('number'), key: z.string(), label: z.string(), required: z.boolean() },
    whole: z.boolean(),
    min: z.number().nullable(),
    max: z.number().nullable(),
  }),
])
export type ServerField = z.infer<typeof ServerFieldSchema>

export const ServerAnswerSchema = z.record(
  z.string().max(200),
  z.union([z.string().max(2000), z.number(), z.boolean()]),
)
export type ServerAnswer = z.infer<typeof ServerAnswerSchema>

/**
 * What a person recognises a thing by, as the server told the run before: a mail's subject, its sender and its date as it was
 * told. Words of others: each is drawn in a place of its own, never joined, or one could be worded like the next.
 */
export const NamedThingSchema = z.object({
  what: z.string().min(1),
  who: z.string().nullable(),
  when: z.string().nullable(),
})
export type NamedThing = z.infer<typeof NamedThingSchema>
export const CallArgumentSchema = z.object({ name: z.string(), value: z.string() })
export type CallArgument = z.infer<typeof CallArgumentSchema>

export const ListedCallSchema = z.object({
  n: z.int().positive(),
  /** Of the things the call is about, when all of them are known. */
  names: z.array(NamedThingSchema),
  /** Every argument that `names` doesn't stand for, whole. */
  args: z.array(CallArgumentSchema),
  /** The whole of what goes out, as every card shows a call. */
  shown: z.string(),
  /** What the server asks about this call, as plain text; null: it asked nothing, or nothing yet. */
  said: z.string().nullable(),
  /** False: it came under "the next ones like it", so nobody saw it on the card. */
  listed: z.boolean(),
  ticked: z.boolean().nullable(),
  state: z.enum(['waiting', 'running', 'done', 'refused', 'failed', 'unknown', 'left_out']),
  /** Why it wasn't done. */
  note: z.string().nullable(),
})
export type ListedCall = z.infer<typeof ListedCallSchema>

export const ApprovalListSchema = z.object({
  /** Whose question it is: Score's own, or the server's. */
  asks: z.enum(['score', 'server']),
  /** What the person calls the connector. */
  server: z.string(),
  tool: z.string(),
  calls: z.array(ListedCallSchema).min(1),
  /** Of a server's question: its fields. */
  fields: z.array(ServerFieldSchema),
  /** "This and the next ones like it": how many more at most; null: not offered. */
  next: z.int().positive().nullable(),
  /** The server asks about each of them by itself, whatever is pressed here. */
  serverAsksToo: z.boolean(),
  /**
   * Of a server's question: the person may tick "Next time, my Allow in Score answers this same question". `open`: the places
   * where another value may stand then (`what`, `who`, `when`), never an argument. Null: not offered.
   */
  remember: z.object({ open: z.array(z.string()) }).nullable(),
})
export type ApprovalList = z.infer<typeof ApprovalListSchema>

/** What a decision on such a card holds beside the choice. */
export const ListAnswerSchema = z.object({
  /** The calls that are allowed, by `n`. A card with more than one, or with names, needs it: so only what drew them can say yes. */
  ticked: z.array(z.int().positive()).max(64).optional(),
  next: z.boolean().optional(),
  /** For a server's question. */
  answer: ServerAnswerSchema.optional(),
  /** This answer counts for the same question from now on. Only with the yes for once, and the security password beside it. */
  remember: z.boolean().optional(),
})
export type ListAnswer = z.infer<typeof ListAnswerSchema>

/** One text of a kept question: its words, and the places that are open. */
export const AnsweredPartSchema = z.array(z.union([z.string(), z.object({ open: z.string() })]))
export type AnsweredPart = z.infer<typeof AnsweredPartSchema>
/** A question of a connector's server that the person answered for good (decision 228). */
export const AnsweredQuestionSchema = z.object({
  id: z.string(),
  tool: z.string(),
  /** Every sentence and every choice of it, in their order. Words of the server. */
  words: z.array(AnsweredPartSchema),
  answer: z.string(),
  at: z.string(),
})
export type AnsweredQuestion = z.infer<typeof AnsweredQuestionSchema>

/** Whether the answer fits the fields: every one that is needed, nothing else, and each as it was asked. */
export function fitsFields(fields: readonly ServerField[], answer: ServerAnswer): boolean {
  if (Object.keys(answer).some((key) => !fields.some((field) => field.key === key))) return false
  return fields.every((field) => {
    if (!Object.hasOwn(answer, field.key)) return !field.required
    const value = answer[field.key]
    switch (field.kind) {
      case 'choice':
        return field.options.some((option) => option.value === value)
      case 'yes_no':
        return typeof value === 'boolean'
      case 'text':
        return typeof value === 'string' && value.length >= field.min && value.length <= field.max
      case 'number':
        return (
          typeof value === 'number' &&
          Number.isFinite(value) &&
          (!field.whole || Number.isInteger(value)) &&
          (field.min === null || value >= field.min) &&
          (field.max === null || value <= field.max)
        )
    }
  })
}

/** The one field that is a choice, so that its options can be the buttons; null: the card draws a small form. */
export const onlyChoice = (fields: readonly ServerField[]) =>
  fields.length === 1 && fields[0]!.kind === 'choice' ? fields[0]! : null

/** The answer that says yes for this once and nothing more; null: there is none, or the question has more than that one choice. */
export function oneTimeYes(fields: readonly ServerField[]): ServerAnswer | null {
  const choice = onlyChoice(fields)
  const once = choice?.options.find(({ value }) => value === ONCE)
  return choice && once && !once.always ? { [choice.key]: ONCE } : null
}

/**
 * Whether a browser says that it runs on a phone: what counts for good isn't decided there. A wish of the owner, not a lock: the
 * lock is the password.
 */
export const isPhone = (userAgent: string | undefined): boolean =>
  /Mobi|Android|iPhone|iPod/i.test(userAgent ?? '')

/** How far the calls of a card are: "7 of 9 done, 2 refused by Gmail". Null while it still asks. */
export function listProgress({ calls, server }: Pick<ApprovalList, 'calls' | 'server'>) {
  const count = (state: ListedCall['state']) => calls.filter((call) => call.state === state).length
  const started = calls.filter((call) => call.state !== 'left_out')
  if (started.length === 0 || started.every((call) => call.state === 'waiting')) return null
  const parts = [
    `${count('done')} of ${started.length} done`,
    ...(count('refused') ? [`${count('refused')} refused by ${server}`] : []),
    ...(count('failed') ? [`${count('failed')} not done`] : []),
    ...(count('unknown') ? [`${count('unknown')} unknown`] : []),
    ...(count('left_out') ? [`${count('left_out')} left out by you`] : []),
  ]
  return parts.join(', ')
}
