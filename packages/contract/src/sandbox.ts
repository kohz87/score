import { z } from 'zod'

// Where the tools of a Score agent run (RT-runtime.md 7; contract section 24). It imports nothing, so `types.ts` can use it.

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
})
export type SandboxStatus = z.infer<typeof SandboxStatusSchema>

/**
 * Why an approval of a Score agent ended without an answer. `cancelled`: an error in Score. `run_ended`: the turn ended in
 * another way than by Stop or a restart.
 */
export const ApprovalClosedReasonSchema = z.enum([
  'stopped',
  'restarted',
  'settings_changed',
  'run_ended',
  'expired',
  'cancelled',
])
export type ApprovalClosedReason = z.infer<typeof ApprovalClosedReasonSchema>

/** What an approval has only for `score-agent`. Without `grant` (what `session` would cover, in words) `session` isn't offered. */
export const SCORE_AGENT_APPROVAL_FIELDS = {
  sandbox: ApprovalPlaceSchema.optional(),
  grant: z.string().nullable().optional(),
  closedReason: ApprovalClosedReasonSchema.optional(),
}
