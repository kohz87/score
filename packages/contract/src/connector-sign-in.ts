import { z } from 'zod'
import { McpServerIdSchema } from './mcp-server-id.ts'

// Connectors that a person signs in to in the browser (RT.R3-10; contract section 24). No answer holds a token, a client
// secret or a part of one; the address a person is sent to holds only what the service needs to ask them.

/** Where a service sends the person back to: this path on the address at which this browser has Score open, and no other. */
export const SIGN_IN_RETURN_PATH = '/b/connectors/signed-in'

const Scope = (name: string) => `https://www.googleapis.com/auth/${name}`
/** What a person may tick for Google. Each asks for its own scopes and no more. */
export const GOOGLE_RIGHTS = {
  'gmail.read': { service: 'gmail', label: 'Read mail', scopes: [Scope('gmail.readonly')] },
  'gmail.drafts': { service: 'gmail', label: 'Write drafts', scopes: [Scope('gmail.compose')] },
  'gmail.sort': {
    service: 'gmail',
    label: 'Sort mail: labels and archive',
    scopes: [Scope('gmail.modify')],
  },
  'calendar.read': {
    service: 'calendar',
    label: 'Read events and free times',
    scopes: [
      Scope('calendar.calendarlist.readonly'),
      Scope('calendar.events.freebusy'),
      Scope('calendar.events.readonly'),
    ],
  },
  'calendar.change': {
    service: 'calendar',
    label: 'Create and move events',
    scopes: [Scope('calendar.events')],
  },
} as const
export const GoogleRightSchema = z.enum(
  Object.keys(GOOGLE_RIGHTS) as [keyof typeof GOOGLE_RIGHTS, ...(keyof typeof GOOGLE_RIGHTS)[]],
)
export type GoogleRight = z.infer<typeof GoogleRightSchema>
export type GoogleService = (typeof GOOGLE_RIGHTS)[GoogleRight]['service']

export const ConnectorSignInSchema = z.object({
  /** `needed`: nobody is signed in. `again`: the service no longer takes the sign-in, so a person has to do it again. */
  state: z.enum(['needed', 'signed_in', 'again']),
  /** The same for connectors that share one sign-in. */
  group: z.string().min(1).max(40),
  with: z.enum(['google', 'service']),
  /** The host whose page asks the person to sign in; null while it isn't known. */
  host: z.string().max(260).nullable(),
  /** That page belongs to another site than the connector, as far as the names tell. The person has to read so first. */
  elsewhere: z.boolean(),
  /** The address the sign-in is for, when that isn't the connector's own but one around it. */
  wider: z.string().max(4096).nullable(),
  /** The service registers nobody by itself: a person makes a client there and types its ID. */
  typesClient: z.boolean(),
  /** The ID of that client. It is no secret. */
  clientId: z.string().max(512).nullable(),
  /** What was typed with that ID is kept too, so it needn’t be typed again. */
  clientKept: z.boolean(),
  /** What is ticked for Google; empty for every other service. */
  rights: z.array(GoogleRightSchema),
  /** When it began to wait for “Sign in again”, or since when there is trouble with it. */
  since: z.string().nullable(),
  /**
   * It is signed in and doesn't work: the service refused the client's ID or secret, refused to renew, or gave more than was
   * ticked; or this one server (`server`) doesn't take a sign-in that holds for the others.
   */
  trouble: z.enum(['client', 'renewal', 'wider', 'server']).nullable(),
  /** Google: rights the sign-in still has and no connector uses, because it was removed or lost a tick. */
  stillCovers: z.array(GoogleRightSchema),
})
export type ConnectorSignIn = z.infer<typeof ConnectorSignInSchema>

const Printable = z.string().regex(/^[\x21-\x7e]+$/)
const ClientId = Printable.max(512)
const ClientSecret = Printable.min(8).max(512)
const Password = z.string().min(1).max(1024)
/** A secret belongs to the ID it is typed with. */
const together = (body: { clientId?: unknown; clientSecret?: unknown }) =>
  body.clientSecret === undefined || body.clientId !== undefined

export const StartSignInRequestSchema = z
  .strictObject({
    clientId: ClientId.optional(),
    clientSecret: ClientSecret.optional(),
    password: Password,
    /** What the page said of where it leads. Another site, or an address around the connector's, is refused without it. */
    shown: z
      .strictObject({
        host: z.string().max(260).nullable(),
        wider: z.string().max(4096).nullable(),
      })
      .optional(),
  })
  .refine(together, { path: ['clientId'] })
export type StartSignInRequest = z.infer<typeof StartSignInRequestSchema>

export const StartGoogleSignInRequestSchema = z
  .strictObject({
    rights: z.array(GoogleRightSchema).min(1).max(5),
    clientId: ClientId.optional(),
    clientSecret: ClientSecret.optional(),
    password: Password,
  })
  .refine(together, { path: ['clientId'] })
export type StartGoogleSignInRequest = z.infer<typeof StartGoogleSignInRequestSchema>

/** Where this browser goes now. */
export const StartSignInResponseSchema = z.object({ address: z.url({ protocol: /^https?$/ }) })
export type StartSignInResponse = z.infer<typeof StartSignInResponseSchema>

/** What the service gave the return address. Works once, in the browser that started it. */
export const FinishSignInRequestSchema = z.strictObject({
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z.string().min(1).max(4096).optional(),
  error: z.string().max(200).optional(),
  iss: z.string().max(500).optional(),
})
export type FinishSignInRequest = z.infer<typeof FinishSignInRequestSchema>
/** The connectors that are signed in now; the first is the one to show. */
export const FinishSignInResponseSchema = z.object({ ids: z.array(McpServerIdSchema).min(1) })
export type FinishSignInResponse = z.infer<typeof FinishSignInResponseSchema>

export const SignOutRequestSchema = z.strictObject({})
export type SignOutRequest = z.infer<typeof SignOutRequestSchema>

/** `connector.updated`: the ID only, as this stream isn't kept from a browser that isn't paired. */
export const ConnectorUpdatedSchema = z.object({ id: McpServerIdSchema })

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
/** The endings of names that exist only at home; Google takes none of them. */
const HOME_NAME = /\.(?:local|localhost|lan|home|internal|intranet|corp|home\.arpa)$/

/**
 * Whether a service can send a person back to Score at this origin, as the browser has it open. `loopback` and a name with
 * https work everywhere. Google takes no address made of numbers and no name of a home network.
 */
export function canReturnTo(origin: string, service: 'google' | 'service'): boolean {
  if (!URL.canParse(origin)) return false
  const { protocol, hostname } = new URL(origin)
  if (LOOPBACK.has(hostname)) return protocol === 'http:' || protocol === 'https:'
  if (protocol !== 'https:') return false
  if (service === 'service') return true
  const numbers = /^[\d.]+$/.test(hostname) || hostname.startsWith('[')
  return !numbers && hostname.includes('.') && !HOME_NAME.test(hostname)
}
