import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// What the main agent may do by itself (RT.U5-1, step B; contract section 31). A rule only narrows what is allowed anyway.

/** In the order the page shows them. */
export const ACTION_KINDS = [
  ...(['read', 'draft', 'give', 'meeting'] as const),
  ...(['send', 'publish', 'delete', 'buy'] as const),
] as const
export const ActionKindSchema = z.enum(ACTION_KINDS)
export type ActionKind = z.infer<typeof ActionKindSchema>

/** What each is called, for the page, the cards and the agent. */
export const ACTION_NAMES: Readonly<Record<ActionKind, string>> = {
  read: 'Read mail, calendar and files',
  draft: 'Write drafts and notes',
  give: 'Give work to other agents',
  meeting: 'Create or move a meeting',
  send: 'Send mail or a message',
  publish: 'Push or publish',
  delete: 'Delete something',
  buy: 'Buy something',
}

/** `do`: as it is without a rule. `ask`: the person is asked each time. `never`: it doesn't happen, whatever else allows it. */
export const ActionRuleSchema = z.enum(['do', 'ask', 'never'])
export type ActionRule = z.infer<typeof ActionRuleSchema>

export const ActionRulesSchema = z.record(ActionKindSchema, ActionRuleSchema)
export type ActionRules = z.infer<typeof ActionRulesSchema>

/** What counts until the person says something else. */
export const DEFAULT_ACTION_RULES: Readonly<ActionRules> = {
  ...{ read: 'do', draft: 'do', give: 'do', meeting: 'ask' },
  ...{ send: 'ask', publish: 'ask', delete: 'ask', buy: 'never' },
}

/** `do` for one of these takes the security password: it reaches other people, or can't be taken back. */
export const PASSWORD_KINDS: readonly ActionKind[] = ['meeting', 'send', 'publish', 'delete', 'buy']
export const needsPassword = (kind: ActionKind, rule: ActionRule): boolean =>
  rule === 'do' && PASSWORD_KINDS.includes(kind)

export const HomeRulesResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  /** Null: there is no main agent, and so no rules. */
  main: z
    .object({
      agentId: AgentIdSchema,
      rules: ActionRulesSchema,
      /** RT.U5-6: whose work starts also after mail or the web. `problem`: why the agent can't be ticked. */
      startAnyway: z
        .array(
          z.object({ agentId: AgentIdSchema, on: z.boolean(), problem: z.string().nullable() }),
        )
        .default([]),
    })
    .nullable(),
})
export type HomeRulesResponse = z.infer<typeof HomeRulesResponseSchema>

export const PutStartAnywayRequestSchema = z.strictObject({
  /** The main agent the page showed. */
  giver: AgentIdSchema,
  agentId: AgentIdSchema,
  on: z.boolean(),
  /** Only to turn it on. */
  password: z.string().min(1).max(1024).optional(),
})
export type PutStartAnywayRequest = z.infer<typeof PutStartAnywayRequestSchema>

export const PutHomeRuleRequestSchema = z.strictObject({
  /** Whom the page showed. */
  agentId: AgentIdSchema,
  kind: ActionKindSchema,
  rule: ActionRuleSchema,
  /** Only for what `needsPassword` names. */
  password: z.string().min(1).max(1024).optional(),
})
export type PutHomeRuleRequest = z.infer<typeof PutHomeRuleRequestSchema>
