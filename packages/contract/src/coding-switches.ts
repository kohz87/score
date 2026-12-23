import { z } from 'zod'
import { CodingSignedInSchema } from './coding-sign-in.ts'
import { CliStateSchema, SwitchedCodingRuntimeSchema } from './coding.ts'

// §8 Coding agents: the programs that only a person's switch lets Score start (RT.CC-1, decision 200). A program is one by
// standing in `SwitchedCodingRuntimeSchema`; nothing here names one.

/** How many turns of all its agents together may run at once. */
export const CODING_AT_ONCE_MAX = 3
export const CodingAtOnceSchema = z.int().min(1).max(CODING_AT_ONCE_MAX)

/** How the sentence of a turn begins that waits only for a free place: on the agent's page and, as `typing`, in its chat. */
export const WAITS_FOR_PLACE = 'Waiting for its turn'

export const CodingSwitchSchema = z
  .object({
    runtime: SwitchedCodingRuntimeSchema,
    label: z.string().min(1),
    on: z.boolean(),
    atOnce: CodingAtOnceSchema,
    /** What was found on this computer; null while it is off, for then the program isn't even asked for its version. */
    program: z
      .object({
        state: CliStateSchema,
        version: z.string().nullable(),
        /** Why it can't run, or null. */
        message: z.string().nullable(),
        /** The program's own word, and nothing else of its answer. */
        signedIn: CodingSignedInSchema,
      })
      .strict()
      .nullable(),
  })
  .strict()
export type CodingSwitch = z.infer<typeof CodingSwitchSchema>
export const CodingSwitchesResponseSchema = z
  .object({ items: z.array(CodingSwitchSchema) })
  .strict()

/** What isn't named stays. Turning a program on needs the security password; turning it off never does. */
export const CodingSwitchPatchSchema = z
  .strictObject({
    on: z.boolean().optional(),
    atOnce: CodingAtOnceSchema.optional(),
    password: z.string().max(1024).optional(),
  })
  .refine((value) => value.on !== undefined || value.atOnce !== undefined)
export type CodingSwitchPatch = z.infer<typeof CodingSwitchPatchSchema>
