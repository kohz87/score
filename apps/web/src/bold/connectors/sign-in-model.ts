import {
  canReturnTo,
  GOOGLE_RIGHTS,
  SIGN_IN_RETURN_PATH,
  type ConnectorSignIn,
  type GoogleRight,
  type McpServer,
} from '@score/contract'
import { hostOf } from './connector-model.ts'

// Connectors that a person signs in to (RT.R3-10), as the page says them.

export const GOOGLE_GUIDE = 'https://developers.google.com/workspace/guides/configure-mcp-servers'
export const ALL_RIGHTS = Object.keys(GOOGLE_RIGHTS) as GoogleRight[]
/** Reading alone is ticked at first. */
export const FIRST_RIGHTS: readonly GoogleRight[] = ['gmail.read', 'calendar.read']

export const returnAddress = (origin: string) => `${origin}${SIGN_IN_RETURN_PATH}`

/** Why nobody can come back to Score at this address, and what to do. Null: they can. */
export function noReturn(origin: string, to: ConnectorSignIn['with']): string | null {
  if (canReturnTo(origin, to)) return null
  const who = to === 'google' ? 'Google' : 'The service'
  const why = canReturnTo(origin, 'service')
    ? `${who} sends nobody back to an address of numbers or a home network’s name, and you have Score open at ${origin}.`
    : `${who} can’t send you back to ${origin}: it isn’t protected by https.`
  return `${why} Sign in once from another address, and it holds everywhere: on the computer Score runs on, through an SSH tunnel to 127.0.0.1 with the same port at both ends, or at Score’s https name, such as the one Tailscale gives it.`
}

/** Said before anybody leaves: another site asks, or for more than this connector. Null: neither. */
export function leadsLine({ url, signIn }: McpServer): string | null {
  if (!signIn || (!signIn.elsewhere && signIn.wider === null)) return null
  const { elsewhere, host, wider } = signIn
  const all = wider === null ? '' : `, and it is for all of ${wider}`
  return elsewhere
    ? `${hostOf(url)} asks you to sign in, and the sign-in belongs to ${host}${all}. Go on only if you expect this.`
    : `This sign-in is for all of ${wider}, not only for this connector. Go on only if you expect this.`
}

const TROUBLE: Record<NonNullable<ConnectorSignIn['trouble']>, string> = {
  client:
    'The service refused the client ID or its secret, so its tools do nothing now. Sign in again, with the right ones.',
  renewal:
    'The service refused to renew the sign-in, so its tools do nothing now. Score asks again by itself. Signing in again may help.',
  wider: 'Google gave more than you ticked, so Score doesn’t use it. Sign in again.',
  server:
    'Google’s server refused the sign-in. The likely cause: “Use this client for an AI-powered agent” is off for your client at Google. Turn it on there, then press Test.',
}
export const troubleLine = ({ signIn }: McpServer) =>
  signIn?.trouble ? TROUBLE[signIn.trouble] : null

/** What the sign-in still opens although no connector uses it. Null: nothing. */
export const coversLine = ({ signIn }: McpServer): string | null =>
  signIn && signIn.stillCovers.length > 0
    ? `This sign-in still covers more than your connectors use: ${signIn.stillCovers.map((right) => GOOGLE_RIGHTS[right].label.toLowerCase()).join(', ')}.`
    : null
/** Said when one of Google's connectors is removed while another stays. */
export function sharedWith(server: McpServer, servers: readonly McpServer[]): McpServer | null {
  const { signIn } = server
  if (signIn?.with !== 'google' || signIn.state !== 'signed_in' || signIn.rights.length === 0)
    return null
  return (
    servers.find(
      (one) =>
        one.id !== server.id &&
        one.signIn?.group === signIn.group &&
        one.signIn.state === 'signed_in',
    ) ?? null
  )
}

export const signInState = (server: McpServer) => server.signIn?.state ?? null
/** Wants a person before it does anything. */
export const waitsForPerson = (server: McpServer) =>
  server.signIn !== undefined && server.signIn.state !== 'signed_in'

/** The sign-ins that ended by themselves, one for each however many connectors share it; the newest first. */
export interface EndedSignIn {
  group: string
  /** The connector its card opens. */
  id: string
  names: string[]
  since: string
}
export function endedSignIns(servers: readonly McpServer[]): EndedSignIn[] {
  const ended = new Map<string, EndedSignIn>()
  for (const { id, label, signIn } of servers) {
    // A client that was refused waits for a person too: nobody else can give another.
    if (signIn?.state !== 'again' && signIn?.trouble !== 'client') continue
    const known = ended.get(signIn.group)
    if (known) known.names.push(label)
    else
      ended.set(signIn.group, {
        group: signIn.group,
        id,
        names: [label],
        since: signIn.since ?? '',
      })
  }
  return [...ended.values()].sort((a, b) => b.since.localeCompare(a.since))
}

/** One client for both of Google's connectors, and what is ticked now. */
export function googleNow(servers: readonly McpServer[]) {
  const all = servers.filter(({ signIn }) => signIn?.with === 'google')
  const rights = all.flatMap(({ signIn }) => signIn!.rights)
  return {
    servers: all,
    /** The ID and its secret are stored. */
    client: all.find(({ signIn }) => signIn!.clientKept)?.signIn!.clientId ?? null,
    rights: rights.length > 0 ? rights : [...FIRST_RIGHTS],
  }
}
/** The services a person hasn't added yet. */
export const googleMissing = (servers: readonly McpServer[]) => {
  const here = new Set(googleNow(servers).servers.map(({ url }) => new URL(url).host))
  return (
    [
      ['Gmail', 'gmailmcp.googleapis.com', 'Read mail, sort it and write drafts'],
      ['Google Calendar', 'calendarmcp.googleapis.com', 'Read your calendar and change it'],
    ] as const
  ).flatMap(([name, host, line]) => (here.has(host) ? [] : [{ name, line }]))
}
