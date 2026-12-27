import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// Reports in the app (decision 235): the figures of the page Reports (contract section 9) as a phone shows them. The promise of
// `phone-app.ts` holds here too: fields are only added.

/** Today, the last 7 days and the last 28, today among them. Days are those of the phone's time zone. */
export const AppReportRangeSchema = z.enum(['today', '7d', '4w'])
export type AppReportRange = z.infer<typeof AppReportRangeSchema>
export const AppReportQuerySchema = z
  .object({ range: AppReportRangeSchema, tz: z.string().min(1).max(64) })
  .strict()

const Usd = z.number().nonnegative()
const Count = z.int().nonnegative()
/** An amount with what it leaves out: a run without a known cost is counted here and never as $0. */
export const AppSpendSchema = z.object({
  /** Null: nothing of it is known. */
  usd: Usd.nullable(),
  estimated: z.boolean(),
  unknownRuns: Count,
  /** False: somebody only said that something is not known, so `unknownRuns` is no number to show. */
  counted: z.boolean(),
  openRuns: Count,
})
export type AppSpend = z.infer<typeof AppSpendSchema>
/** Tokens at the price of an API. A gauge, never money that was spent. Null: nothing of it has a price. */
export const AppGaugeSchema = z.object({ usd: Usd.nullable(), atMost: z.boolean() })
const line = z
  .string()
  .max(300)
  .regex(/^[^\r\n]*$/)

export const AppReportSchema = z.object({
  range: AppReportRangeSchema,
  timezone: z.string(),
  /** When Score counted. */
  at: z.iso.datetime(),
  /** What was billed to the person's API keys, of runs and of what apps asked. */
  billed: AppSpendSchema,
  /** Of the billed runs. `some`: more were used than Score was told. Null: it was told of none. */
  tokens: z.object({ read: Count, written: Count, some: z.boolean() }).nullable(),
  /** Oldest first. Empty: the amounts can't be split like this. A bar without `usd` is not known; `some`: it leaves something out. */
  bars: z
    .array(z.object({ label: z.string().max(20), usd: Usd.nullable(), some: z.boolean() }))
    .max(7),
  /** Only with a run of a coding agent in the range. In no other amount. */
  coding: AppGaugeSchema.extend({ noPriceRuns: Count, notCounted: Count }).nullable(),
  agents: z
    .array(
      z.object({
        id: AgentIdSchema,
        name: z.string(),
        color: z.string(),
        shape: z.string(),
        finished: Count,
        /** Null: only a program on the person's own plan ran, so nothing was billed. */
        spend: AppSpendSchema.nullable(),
      }),
    )
    .max(200),
  /** The newest first. What was put right since isn't in it. */
  wrong: z.object({
    items: z
      .array(
        z.object({
          id: z.string(),
          title: line,
          why: line.nullable(),
          at: z.iso.datetime(),
          agentId: AgentIdSchema.nullable(),
          /** How often, for a repeating job. */
          count: z.int().positive(),
          /** Where it leads, when this phone sees it. All null: only the line. */
          taskId: z.string().nullable(),
          chatId: z.string().nullable(),
          topicId: z.string().nullable(),
        }),
      )
      .max(10),
    /** Those that are only on the web. */
    more: Count,
  }),
})
export type AppReport = z.infer<typeof AppReportSchema>
