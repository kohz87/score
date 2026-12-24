import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  selectClientAuthMethod,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'
import { OAuthError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type { OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { checkResourceAllowed } from '@modelcontextprotocol/sdk/shared/auth-utils.js'
import { oauthFetch, signInAddressProblem } from './oauth-fetch.ts'
import type { PinnedDeps } from './pinned-client.ts'

// Signing in at a service by the authorization rules of MCP 2025-11-25, with the SDK's own functions over Score's checked
// connections. Whatever goes wrong becomes a code: no word of a service gets any further.

export type SignInProblem =
  /** It names no sign-in that Score can use. */
  | 'no_sign_in'
  /** It doesn't offer PKCE with S256. */
  | 'no_pkce'
  | 'address'
  | 'unreachable'
  /** The code or the refresh token is over, for good (`invalid_grant`). Nothing else means that. */
  | 'ended'
  /** It doesn't take the client: its ID or its secret. */
  | 'client'
  /** It doesn't take the scope, the resource, or some part it doesn't name. Without that part it may say yes. */
  | 'scope'
  | 'resource'
  | 'request'
  /** Any other no. */
  | 'refused'
  | 'unreadable'

export class SignInError extends Error {
  override readonly name = 'SignInError'
  readonly code: SignInProblem
  constructor(code: SignInProblem) {
    super(`Sign-in: ${code}`)
    this.code = code
  }
}

/** The service as it was found once. What is sent later goes to exactly these addresses. */
export interface SignInService {
  issuer: string
  authorizationEndpoint: string
  tokenEndpoint: string
  registrationEndpoint: string | null
  revocationEndpoint: string | null
  /** The ways a client can say who it is, as the service lists them. */
  tokenAuth: string[]
  /** It always says who answers (RFC 9207), so an answer without it is somebody else's. */
  saysIssuer: boolean
  /** It keeps a sign-in going only for those who ask for it by this scope. */
  offlineScope: boolean
}
export interface FoundSignIn {
  service: SignInService
  resource: string
  scope: string | null
}
const SHOWN_HOST = 260
const SHOWN_ADDRESS = 4096
/** The host whose page will ask the person. */
export const pageHost = ({ authorizationEndpoint }: Pick<SignInService, 'authorizationEndpoint'>) =>
  new URL(authorizationEndpoint).host
export interface SignInClient {
  id: string
  secret: string | null
}
export interface GivenTokens {
  access: string
  refresh: string | null
  /** Seconds; null: the service doesn't say. */
  lasts: number | null
  scope: string | null
}

const MEANS: Readonly<Record<string, SignInProblem>> = {
  server_error: 'unreachable',
  temporarily_unavailable: 'unreachable',
  too_many_requests: 'unreachable',
  invalid_grant: 'ended',
  invalid_client: 'client',
  unauthorized_client: 'client',
  invalid_scope: 'scope',
  invalid_target: 'resource',
  invalid_request: 'request',
}
function problemOf(error: unknown): SignInError {
  if (error instanceof SignInError) return error
  if (error instanceof OAuthError) return new SignInError(MEANS[error.errorCode] ?? 'refused')
  if (error instanceof Error && error.name === 'SignInUnreachable')
    return new SignInError('unreachable')
  return new SignInError('unreadable')
}
async function saying<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    throw problemOf(error)
  }
}

/** One service, spelled with or without the slash at its end. */
export function sameIssuer(a: string, b: string): boolean {
  if (!URL.canParse(a) || !URL.canParse(b)) return false
  const plain = (text: string) => new URL(text).href.replace(/\/$/, '')
  return plain(a) === plain(b)
}

export interface OAuthDeps {
  /** The connector's own host, when it is marked as one of the person's own network. */
  localHost: string | null
  net?: PinnedDeps | undefined
}

/** The service at this address. Its own word about itself must name the address it was found at. */
export async function findService(
  issuer: string,
  { localHost, net }: OAuthDeps,
): Promise<SignInService> {
  if (signInAddressProblem(issuer, localHost) !== null) throw new SignInError('address')
  const found = await saying(
    discoverAuthorizationServerMetadata(issuer, { fetchFn: oauthFetch(localHost, net) }),
  )
  if (!found) throw new SignInError('no_sign_in')
  if (!sameIssuer(found.issuer, issuer)) throw new SignInError('unreadable')
  if (!found.response_types_supported.includes('code')) throw new SignInError('no_sign_in')
  // Left out counts as no: the rules of MCP forbid going on then.
  if (!found.code_challenge_methods_supported?.includes('S256')) throw new SignInError('no_pkce')
  const revocation = 'revocation_endpoint' in found ? found['revocation_endpoint'] : undefined
  const service: SignInService = {
    issuer: found.issuer,
    authorizationEndpoint: found.authorization_endpoint,
    tokenEndpoint: found.token_endpoint,
    registrationEndpoint: found.registration_endpoint ?? null,
    revocationEndpoint: typeof revocation === 'string' ? revocation : null,
    tokenAuth: found.token_endpoint_auth_methods_supported ?? [],
    saysIssuer:
      'authorization_response_iss_parameter_supported' in found &&
      found['authorization_response_iss_parameter_supported'] === true,
    offlineScope: found.scopes_supported?.includes('offline_access') ?? false,
  }
  const { authorizationEndpoint, tokenEndpoint, registrationEndpoint } = service
  for (const address of [authorizationEndpoint, tokenEndpoint, registrationEndpoint])
    if (address !== null && signInAddressProblem(address, localHost) !== null)
      throw new SignInError('address')
  // Without https only where the service itself was asked without it, which `oauthFetch` does inside the network alone.
  const plain = (address: string | null) => address?.startsWith('http:') ?? false
  if (
    !plain(issuer) &&
    [authorizationEndpoint, tokenEndpoint, registrationEndpoint, service.revocationEndpoint].some(
      plain,
    )
  )
    throw new SignInError('address')
  // Both are shown to the person as they are.
  if (pageHost(service).length > SHOWN_HOST) throw new SignInError('unreadable')
  if (service.revocationEndpoint && signInAddressProblem(service.revocationEndpoint, localHost))
    service.revocationEndpoint = null
  return service
}

/** What signs a person in to the server at `url`. `challenge` is the head of its 401, or null when it gave none. */
export async function findSignIn(
  url: string,
  challenge: Headers | null,
  deps: OAuthDeps,
): Promise<FoundSignIn> {
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(
    new Response(null, { status: 401, headers: challenge ?? {} }),
  )
  const about = await saying(
    discoverOAuthProtectedResourceMetadata(
      url,
      resourceMetadataUrl ? { resourceMetadataUrl } : {},
      oauthFetch(deps.localHost, deps.net),
    ),
  ).catch((error: unknown) => {
    // The SDK says with a plain error that there is no such page: then this server has no sign-in Score knows of.
    if (error instanceof SignInError && error.code === 'unreadable')
      throw new SignInError('no_sign_in')
    throw error
  })
  // A page about another server would have the token made for that one.
  if (about.resource.length > SHOWN_ADDRESS) throw new SignInError('unreadable')
  if (!checkResourceAllowed({ requestedResource: url, configuredResource: about.resource }))
    throw new SignInError('unreadable')
  const issuer = about.authorization_servers?.[0]
  if (issuer === undefined) throw new SignInError('no_sign_in')
  const service = await findService(issuer, deps)
  const wanted = scope ?? about.scopes_supported?.join(' ') ?? ''
  const all = new Set(wanted.split(/\s+/).filter(Boolean))
  if (service.offlineScope) all.add('offline_access')
  return { service, resource: about.resource, scope: all.size ? [...all].join(' ') : null }
}

/** The service as the SDK's functions want it, with the addresses found at the start. */
const metadataOf = (service: Pick<SignInService, 'issuer' | 'tokenEndpoint' | 'tokenAuth'>) => ({
  issuer: service.issuer,
  token_endpoint: service.tokenEndpoint,
  authorization_endpoint: service.tokenEndpoint,
  response_types_supported: ['code'],
  ...(service.tokenAuth.length ? { token_endpoint_auth_methods_supported: service.tokenAuth } : {}),
})
const clientOf = ({ id, secret }: SignInClient) => ({
  client_id: id,
  ...(secret === null ? {} : { client_secret: secret }),
})
/** What may stand in a header and in a sealed row: anything else is no token. */
const TOKEN = /^[\x21-\x7e]{1,8192}$/

function given(tokens: OAuthTokens, hadRefresh: string | null): GivenTokens {
  const { access_token: access, refresh_token: refresh = null, expires_in: lasts, scope } = tokens
  if (tokens.token_type.toLowerCase() !== 'bearer') throw new SignInError('unreadable')
  if (!TOKEN.test(access) || (refresh !== null && !TOKEN.test(refresh)))
    throw new SignInError('unreadable')
  return {
    access,
    refresh: refresh ?? hadRefresh,
    lasts: lasts !== undefined && Number.isFinite(lasts) && lasts >= 0 ? lasts : null,
    scope: scope ?? null,
  }
}

/** Registers Score at the service, for this one return address. */
export async function registerScore(
  service: SignInService,
  { returnTo, scope }: { returnTo: string; scope: string | null },
  { localHost, net }: OAuthDeps,
): Promise<SignInClient & { until: number | null }> {
  if (service.registrationEndpoint === null) throw new SignInError('no_sign_in')
  const { tokenAuth } = service
  const method =
    tokenAuth.length === 0 || tokenAuth.includes('none')
      ? 'none'
      : selectClientAuthMethod({ client_id: '', client_secret: '' }, tokenAuth)
  const made = await saying(
    registerClient(service.issuer, {
      metadata: {
        ...metadataOf(service),
        registration_endpoint: service.registrationEndpoint,
      },
      clientMetadata: {
        client_name: 'Score',
        redirect_uris: [returnTo],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: method,
      },
      ...(scope === null ? {} : { scope }),
      fetchFn: oauthFetch(localHost, net),
    }),
  )
  const { client_id: id, client_secret: secret = null, client_secret_expires_at: until = 0 } = made
  if (!TOKEN.test(id) || (secret !== null && !TOKEN.test(secret)))
    throw new SignInError('unreadable')
  return { id, secret, until: until > 0 ? until * 1000 : null }
}

/** Where the person goes, and the verifier that belongs to it. */
export async function signInPage(
  service: SignInService,
  ask: {
    clientId: string
    returnTo: string
    state: string
    scope: string | null
    resource: string
    extra?: Readonly<Record<string, string>>
  },
): Promise<{ address: string; verifier: string }> {
  const { authorizationUrl, codeVerifier } = await startAuthorization(service.issuer, {
    metadata: {
      ...metadataOf(service),
      authorization_endpoint: service.authorizationEndpoint,
      code_challenge_methods_supported: ['S256'],
    },
    clientInformation: { client_id: ask.clientId },
    redirectUrl: ask.returnTo,
    state: ask.state,
    ...(ask.scope === null ? {} : { scope: ask.scope }),
    resource: ask.resource,
  })
  for (const [name, value] of Object.entries(ask.extra ?? {}))
    authorizationUrl.searchParams.set(name, value)
  return { address: authorizationUrl.href, verifier: codeVerifier }
}

/** What a stored sign-in keeps of its service. */
export type TokenService = Pick<SignInService, 'issuer' | 'tokenEndpoint' | 'tokenAuth'>

export const exchangeCode = async (
  service: TokenService,
  client: SignInClient,
  ask: { code: string; verifier: string; returnTo: string; resource: string },
  { localHost, net }: OAuthDeps,
): Promise<GivenTokens> =>
  given(
    await saying(
      exchangeAuthorization(service.issuer, {
        metadata: metadataOf(service),
        clientInformation: clientOf(client),
        authorizationCode: ask.code,
        codeVerifier: ask.verifier,
        redirectUri: ask.returnTo,
        resource: ask.resource,
        addClientAuthentication: (headers, form) => sayClient(service, client, headers, form),
        fetchFn: oauthFetch(localHost, net),
      }),
    ),
    null,
  )

/** Who asks, in the way the service takes it. */
function sayClient(
  service: TokenService,
  client: SignInClient,
  headers: Headers,
  form: URLSearchParams,
) {
  const method = selectClientAuthMethod(clientOf(client), service.tokenAuth)
  if (method === 'client_secret_basic' && client.secret !== null) {
    const both = [client.id, client.secret].map(encodeURIComponent).join(':')
    headers.set('authorization', `Basic ${Buffer.from(both).toString('base64')}`)
    return
  }
  form.set('client_id', client.id)
  if (client.secret !== null) form.set('client_secret', client.secret)
}

/** A new access token. With `scope` it opens only that much of what the person allowed, with `resource` only that server. */
export const renewTokens = async (
  service: TokenService,
  client: SignInClient,
  ask: { refresh: string; resource: string | null; scope: string | null },
  { localHost, net }: OAuthDeps,
): Promise<GivenTokens> =>
  given(
    await saying(
      refreshAuthorization(service.issuer, {
        metadata: metadataOf(service),
        clientInformation: clientOf(client),
        refreshToken: ask.refresh,
        ...(ask.resource === null ? {} : { resource: ask.resource }),
        // The SDK has no field for a scope here.
        addClientAuthentication: (headers, form) => {
          if (ask.scope !== null) form.set('scope', ask.scope)
          sayClient(service, client, headers, form)
        },
        fetchFn: oauthFetch(localHost, net),
      }),
    ),
    ask.refresh,
  )

/** Tells the service that a token is over (RFC 7009). What it answers changes nothing here. */
export async function revokeToken(
  address: string,
  service: TokenService,
  client: SignInClient,
  { token, kind }: { token: string; kind: 'refresh_token' | 'access_token' },
  { localHost, net }: OAuthDeps,
): Promise<void> {
  const form = new URLSearchParams({ token, token_type_hint: kind })
  const headers = new Headers({ 'content-type': 'application/x-www-form-urlencoded' })
  sayClient(service, client, headers, form)
  const answer = await oauthFetch(localHost, net)(address, { method: 'POST', headers, body: form })
  await answer.body?.cancel()
}
