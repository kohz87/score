import { GOOGLE_RIGHTS, type GoogleRight, type GoogleService } from '@score/contract'

// Google's own servers for mail and calendar (RT.R3-10). The addresses end in `v1self`. Its tools that
// trash always ask the person themselves, and Score shows that question (RT.R3-31). Google doesn't promise that nothing there sends mail, so Score sees to it itself.

export const GOOGLE_ISSUER = 'https://accounts.google.com'
/** Without these a sign-in ends after an hour. */
export const GOOGLE_LASTING = { access_type: 'offline', prompt: 'consent' } as const

export const GOOGLE_CONNECTORS: Readonly<
  Record<GoogleService, { id: string; label: string; url: string }>
> = {
  gmail: { id: 'gmail', label: 'Gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1self' },
  calendar: {
    id: 'google-calendar',
    label: 'Google Calendar',
    url: 'https://calendarmcp.googleapis.com/mcp/v1self',
  },
}

export const servicesOf = (rights: readonly GoogleRight[]): GoogleService[] =>
  (Object.keys(GOOGLE_CONNECTORS) as GoogleService[]).filter((service) =>
    rights.some((right) => GOOGLE_RIGHTS[right].service === service),
  )
export const rightsFor = (rights: readonly GoogleRight[], service: GoogleService): GoogleRight[] =>
  [...new Set(rights)].filter((right) => GOOGLE_RIGHTS[right].service === service)
export const scopesOf = (rights: readonly GoogleRight[]): string[] =>
  rights.flatMap((right): readonly string[] => GOOGLE_RIGHTS[right].scopes)

/** What the person really allowed at Google, where each scope can be unticked again: a right counts with all of its scopes. */
export function allowedRights(asked: readonly GoogleRight[], scope: string | null): GoogleRight[] {
  if (scope === null) return [...asked]
  const given = new Set(scope.split(/\s+/))
  return asked.filter((right) => GOOGLE_RIGHTS[right].scopes.every((one) => given.has(one)))
}

/** Whether somebody got more than was allowed. A service that doesn't say gave what was asked for (RFC 6749, 5.1). */
export function widerThan(given: string | null, allowed: string | null): boolean {
  if (given === null || allowed === null) return false
  const all = new Set(allowed.split(/\s+/))
  return given.split(/\s+/).some((one) => one !== '' && !all.has(one))
}
/** The rights that such words still open, each with all of its scopes. */
export const rightsIn = (scope: string | null): GoogleRight[] =>
  scope === null ? [] : allowedRights(Object.keys(GOOGLE_RIGHTS) as GoogleRight[], scope)

const HOSTS = new Set(Object.values(GOOGLE_CONNECTORS).map(({ url }) => new URL(url).host))
/** Google's servers for mail and calendar, at whatever path and however somebody signed in to them. */
export const isGoogles = (url: string): boolean => URL.canParse(url) && HOSTS.has(new URL(url).host)

const SENDS = /send(?!ers?$)|repl(?:y|ies|ying)|forward|fwd/
/**
 * Whether a tool's name says that it sends, replies or forwards. Google may add such a tool to these servers any day, and the
 * permission for drafts would let it work. A name too many is left out rather than one too few.
 */
export const sendsMail = (name: string): boolean =>
  name
    .replace(/([a-z0-9])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$3 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((part) => SENDS.test(part))
/** No agent may use this one, whatever a person ticked. */
export const isHeldBack = (url: string, tool: string): boolean => isGoogles(url) && sendsMail(tool)
