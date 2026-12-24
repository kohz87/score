import {
  renewTokens,
  SignInError,
  type GivenTokens,
  type OAuthDeps,
  type SignInClient,
  type SignInProblem,
  type TokenService,
} from '../../net/oauth-client.ts'
import type { RenewalPart } from './store.ts'

// One renewal, asked for in the narrowest way the service takes (RT.R3-10c). Each of Google's connectors gets a token for its
// own part by `scope` and `resource`. Nothing Google writes says that it takes those here, so when it refuses one, it is asked
// once more without that part.

/** What to leave out after this refusal, or null when nothing more can be left out. */
function leaveOut(code: SignInProblem, without: readonly RenewalPart[]): RenewalPart | null {
  const parts: readonly RenewalPart[] =
    code === 'scope' || code === 'resource'
      ? [code]
      : // It doesn't name the part: the one that is no part of OAuth itself goes first.
        code === 'request'
        ? ['resource', 'scope']
        : []
  return parts.find((part) => !without.includes(part)) ?? null
}

export async function renewNarrowly(
  service: TokenService,
  client: SignInClient,
  ask: {
    refresh: string
    resource: string
    /** Null: the sign-in is this connector's alone. Then it is asked in one way only. */
    scope: string | null
    /** What this service didn't take before. */
    without: readonly RenewalPart[]
  },
  deps: OAuthDeps,
): Promise<{ given: GivenTokens; without: readonly RenewalPart[] }> {
  const { refresh, resource, scope } = ask
  let { without } = ask
  for (;;)
    try {
      const has = (part: RenewalPart) => !without.includes(part)
      const parts = {
        scope: has('scope') ? scope : null,
        resource: has('resource') ? resource : null,
      }
      return {
        given: await renewTokens(service, client, { refresh, ...parts }, deps),
        // Always in this order, as the table has it.
        without: (['scope', 'resource'] as const).filter((part) => !has(part)),
      }
    } catch (error) {
      const next =
        scope !== null && error instanceof SignInError ? leaveOut(error.code, without) : null
      if (next === null) throw error
      without = [...without, next]
    }
}
