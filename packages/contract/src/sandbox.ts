import { ForAgentSchema } from './long-work-settings.ts'
import { z } from 'zod'
import { ApprovalListSchema } from './approval-lists.ts'

// Where the tools of a Score agent run (RT-runtime.md 7; contract section 24). It imports nothing that needs `types.ts`, so `types.ts` can use it.

/** A new container for each command, or a sandbox on this computer. */
export const SandboxKindSchema = z.enum(['docker', 'local'])
export type SandboxKind = z.infer<typeof SandboxKindSchema>

/** Where one call runs: as the agent's commands do, or in a browser on its own screen or on the shared one (RT.R6). */
export const ApprovalPlaceKindSchema = z.enum(['docker', 'local', 'desk', 'shared-desk'])
export type ApprovalPlaceKind = z.infer<typeof ApprovalPlaceKindSchema>

/** Where a call that waits for a person would run. `kind` null: not known, so nobody can approve it. */
export const ApprovalPlaceSchema = z.object({
  kind: ApprovalPlaceKindSchema.nullable(),
  network: z.boolean(),
  folder: z.string().nullable(),
})
export type ApprovalPlace = z.infer<typeof ApprovalPlaceSchema>

/** `reason` is a sentence for the person, and null while it is ready. */
const ReadySchema = z.object({ ready: z.boolean(), reason: z.string().nullable() })
export const SandboxStatusSchema = z.object({
  docker: ReadySchema,
  /** `note`: what is weaker here although it is ready, as a sentence. */
  local: ReadySchema.extend({ note: z.string().nullable() }),
  /** Screens with a browser for Score's own agents. */
  desk: ReadySchema,
  /** The same with a Linux desktop (decision 263), for these and for coding agents. Absent: an older server. */
  desktop: ReadySchema.optional(),
})
export type SandboxStatus = z.infer<typeof SandboxStatusSchema>

/** RT.R6-9: how many screens of Score's agents are on, and which hosts each reached since Score started. */
export const ScreensStatusSchema = z.object({
  on: z.int().nonnegative(),
  max: z.int().positive(),
  reached: z.array(
    z.object({
      /** Null: the shared browser. */
      agentId: z.string().min(1).nullable(),
      name: z.string(),
      /** The last one reached first. Names only: no path, no query. */
      hosts: z.array(
        z.object({
          host: z.string().min(1),
          times: z.int().positive(),
          lastAt: z.iso.datetime(),
        }),
      ),
    }),
  ),
})
export type ScreensStatus = z.infer<typeof ScreensStatusSchema>

/**
 * Why an approval of a Score agent ended without an answer. `cancelled`: an error in Score. `run_ended`: the turn ended in
 * another way than by Stop or a restart. `call_ended`: a connector's server asked, and its call was over first. `rule_never`: the person's rule for it is Never by now, so a yes that came later did nothing.
 */
export const ApprovalClosedReasonSchema = z.enum([
  'stopped',
  'restarted',
  'settings_changed',
  'rule_never',
  'run_ended',
  'expired',
  'cancelled',
  'call_ended',
])
export type ApprovalClosedReason = z.infer<typeof ApprovalClosedReasonSchema>

/** What an approval has only for `score-agent`. Without `grant` (what `session` would cover, in words) `session` isn't offered. */
export const SCORE_AGENT_APPROVAL_FIELDS = {
  sandbox: ApprovalPlaceSchema.optional(),
  grant: z.string().nullable().optional(),
  closedReason: ApprovalClosedReasonSchema.optional(),
  /**
   * Only where a coding program asks (RT.CC-11): it runs on this computer as the person, outside any sandbox. `name` is the
   * program, `words` how the agent described the call, `hides` whether a key was taken out of `command`.
   * `box` (decision 266): it asks to run outside the closed box of its commands, to download packages into it, or stays in it
   * and a check of the project asks.
   */
  program: z
    .object({
      ...{ name: z.string().min(1), words: z.string().nullable(), hides: z.boolean() },
      box: z.enum(['leaves', 'downloads', 'stays']).optional(),
    })
    .optional(),
  /** Only in long work: "always for this agent" would put exactly this on its list (decision 245), with the password. */
  forAgent: ForAgentSchema.optional(),
  /** Only of a connector's tool (RT.R3-31): the calls it asks about, or the server's own question. */
  list: ApprovalListSchema.optional(),
}
