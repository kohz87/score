import { addressProblem } from './address-problem.ts'
import { pinnedRequest, type PinnedDeps } from './pinned-client.ts'

// The one way to a service that signs a person in (RT.R3-10), in the shape of a `fetch` for the SDK's sign-in functions.
// Every address there comes from outside, so each passes the check of a connector's own address, and no redirect is followed.
// A person who ticks “on my own network” means one computer: only that host may be a private address, and only a private
// address may go without https.

const LIMITS = {
  ...{ maxBytes: 262_144, connectMs: 10_000 },
  ...{ firstByteMs: 15_000, idleMs: 15_000, totalMs: 20_000 },
}
const WITHOUT_BODY = new Set([204, 205, 304])

/**
 * Why Score doesn't go there, or null. A query is allowed here: an address of a sign-in may have one. `localHost` is the host
 * of a connector that was marked as local.
 */
export function signInAddressProblem(address: string, localHost: string | null): string | null {
  if (!URL.canParse(address)) return "This isn't a web address."
  const url = new URL(address)
  const local = url.hostname === localHost
  url.search = ''
  if (address.includes('#')) return 'An address of a sign-in has no "#".'
  return addressProblem(url.href.replace(/\?$/, ''), local)
}

/** The service couldn't be asked. Nothing is said of the address: it can hold what it likes. */
export class SignInUnreachable extends Error {
  override readonly name = 'SignInUnreachable'
  constructor() {
    super('The sign-in service could not be reached')
  }
}

export function oauthFetch(localHost: string | null, net?: PinnedDeps): typeof fetch {
  return async (input, init) => {
    const address = input instanceof Request ? input.url : String(input)
    const method = init?.method === 'POST' ? 'POST' : 'GET'
    if (signInAddressProblem(address, localHost) !== null) throw new SignInUnreachable()
    const { origin, hostname, protocol, pathname, search } = new URL(address)
    const inside = protocol === 'http:' ? 'inside' : 'typed_local'
    const body = init?.body
    try {
      const answer = await pinnedRequest(
        { ...LIMITS, allow: hostname === localHost ? inside : 'public', origin },
        {
          ...{ method, path: pathname + search },
          headers: { ...Object.fromEntries(new Headers(init?.headers)), 'user-agent': 'Score' },
          // What the SDK sends: a text, or the fields of a form.
          ...(typeof body === 'string' || body instanceof URLSearchParams
            ? { body: String(body) }
            : {}),
        },
        new AbortController().signal,
        net,
      )
      const { status, headers } = answer
      const moved = status >= 300 && status < 400
      if (!moved && !WITHOUT_BODY.has(status)) return new Response(answer.body, { status, headers })
      await answer.body.cancel()
      // To the SDK a page that moved is one that isn't there.
      return new Response(null, { status: moved ? 404 : status })
    } catch {
      throw new SignInUnreachable()
    }
  }
}
