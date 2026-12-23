import { z } from 'zod'
import { OfferedCodingRuntimeSchema, type CodingRuntime } from './coding.ts'

// §8 Coding agents: whether a coding program is signed in, and signing it in from the browser (RT.CX-1).

/** Whether the routes below know this program: those this version starts. */
export const signsInHere = (runtime: CodingRuntime): boolean =>
  OfferedCodingRuntimeSchema.safeParse(runtime).success

/** `unknown`: the program gave an answer Score doesn't know, or none. */
export const CodingSignedInSchema = z.enum(['signed_in', 'signed_out', 'unknown'])
export type CodingSignedIn = z.infer<typeof CodingSignedInSchema>

/** The only host an address may have: the one Codex's own device sign-in uses. */
export const SIGN_IN_HOST = 'auth.openai.com'
/** Written out whole: no user, port, query, fragment, dots or escapes, so nothing in it can mean another place. */
export const SignInAddressSchema = z
  .string()
  .max(200)
  .regex(/^https:\/\/auth\.openai\.com(?:\/[A-Za-z0-9_-]+)+$/)
export const SignInCodeSchema = z.string().regex(/^[A-Z0-9]{3,8}-[A-Z0-9]{3,8}$/)

export const CodingSignInOutcomeSchema = z.enum([
  'signed_in',
  /** The program ended well, but its own status doesn't say that it is signed in. */
  'unconfirmed',
  'cancelled',
  'expired',
  /** The account or its workspace doesn't allow a sign-in with a code. */
  'refused',
  /** The program's answer isn't one Score knows. */
  'unrecognised',
  'failed',
])
export type CodingSignInOutcome = z.infer<typeof CodingSignInOutcomeSchema>

const id = z.uuid()
export const CodingSignInRunSchema = z.discriminatedUnion('state', [
  z.object({ id, state: z.literal('starting') }).strict(),
  z
    .object({
      id,
      state: z.literal('waiting'),
      address: SignInAddressSchema,
      code: SignInCodeSchema,
      /** What is left of the time the program named; null when it named none. */
      secondsLeft: z.int().min(0).nullable(),
    })
    .strict(),
  z.object({ id, state: z.literal('ending') }).strict(),
  z.object({ id, state: z.literal('ended'), outcome: CodingSignInOutcomeSchema }).strict(),
])
export type CodingSignInRun = z.infer<typeof CodingSignInRunSchema>

export const CodingSignInSchema = z
  .object({ status: CodingSignedInSchema, run: CodingSignInRunSchema.nullable() })
  .strict()
export type CodingSignIn = z.infer<typeof CodingSignInSchema>

export const StartCodingSignInRequestSchema = z.object({ password: z.string().max(1024) }).strict()
