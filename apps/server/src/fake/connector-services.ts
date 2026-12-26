import { createHash, randomBytes } from 'node:crypto'
import { Duplex } from 'node:stream'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { PinnedError } from '../net/pinned-error.ts'
import { MadeUpGmail } from './connector-gmail.ts'
import { headerFault } from './mcp-header-rules.ts'

// Made-up services that sign a person in (RT.R3-10), for fake mode and tests: two of nobody's and Google's by name. They live
// in this process: no connection is opened. The page that asks the person is missing, so whoever plays the person makes the
// code with `madeUpCode` from the address Score sent them to.

const PUBLIC = '93.184.215.14'
/** Registers whoever asks. */
export const OPEN_SERVICE = 'service.example.com'
/** Takes only a client that a person made there. */
export const TYPED_SERVICE = 'typed.example.com'
/** Its people sign in at `OPEN_SERVICE`, for all of this host. */
export const ELSEWHERE_SERVICE = 'tickets.example.net'
const GOOGLE = 'accounts.google.com'
const GOOGLE_TOKENS = 'oauth2.googleapis.com'
const GMAIL = 'gmailmcp.googleapis.com'
const CALENDAR = 'calendarmcp.googleapis.com'
const HOSTS = new Set([
  OPEN_SERVICE,
  TYPED_SERVICE,
  ELSEWHERE_SERVICE,
  GOOGLE,
  GOOGLE_TOKENS,
  GMAIL,
  CALENDAR,
])

const TOOLS: Record<string, [name: string, description: string, reads: boolean][]> = {
  [GMAIL]: [
    ['search_threads', 'Finds conversations', true],
    ['get_thread', 'Reads one conversation', true],
    ['create_draft', 'Writes a draft', false],
    ['trash_thread', 'Moves a conversation to the trash', false],
    ['send_message', 'Sends a mail', false],
    ['replyToThread', 'Answers a conversation', false],
    ['forward-message', 'Forwards a mail', false],
  ],
  [CALENDAR]: [
    ['list_events', 'Lists events', true],
    ['create_event', 'Makes an event', false],
  ],
}
const OWN_TOOLS: (typeof TOOLS)[string] = [['find_ticket', 'Finds a ticket', true]]
/** Whether Google wants an argument in a header nobody knows; here one does, so that the way is walked. */
const schemaOf = (name: string) => ({
  type: 'object',
  properties:
    name === 'trash_thread'
      ? { threadId: { type: 'string', 'x-mcp-header': 'Thread-Id' } }
      : { q: { type: 'string' } },
})

export interface SentThere {
  host: string
  method: string
  /** Path and query. */
  path: string
  headers: Record<string, string>
  body: string
}
export interface SaidThere {
  status: number
  headers?: Record<string, string>
  body?: unknown
  /** Instead of a body: an answer that stays open and is written as it goes. */
  events?: (say: (message: unknown) => void, end: () => void) => void
}
interface Message {
  id?: number
  method: string
  params?: { protocolVersion?: string }
}
interface Given {
  issuer: string
  clientId: string
  scope: string
  /** The connector the token is for: the host of `resource`. Empty: any that this issuer signs in to. */
  host: string
  /** Its sign-in, to end all of its tokens at once. */
  family: string
}

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')
/**
 * What the made-up service would give the person who pressed “Allow” at `address`. `allowed` is less than was asked, when it is
 * given; `ends`: the sign-in is over at once, and nothing renews it.
 */
export function madeUpCode(
  address: string,
  over: { allowed?: string; ends?: boolean } = {},
): string {
  const asked = new URL(address).searchParams
  const parts = [
    asked.get('code_challenge') ?? '',
    asked.get('client_id') ?? '',
    asked.get('redirect_uri') ?? '',
    over.allowed ?? asked.get('scope') ?? '',
    over.ends ? 'ends' : randomBytes(6).toString('hex'),
  ]
  return Buffer.from(JSON.stringify(parts)).toString('base64url')
}

/** One request as it came in. Null: it isn't whole yet. */
function whole(raw: string): Omit<SentThere, 'host'> | null {
  const end = raw.indexOf('\r\n\r\n')
  if (end < 0) return null
  const [first = '', ...lines] = raw.slice(0, end).split('\r\n')
  const headers = Object.fromEntries(
    lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]),
  ) // prettier-ignore
  const body = raw.slice(end + 4)
  if (Buffer.byteLength(body, 'latin1') < Number(headers['content-length'] ?? 0)) return null
  const [method = '', path = ''] = first.split(' ')
  return { method, path, headers, body: Buffer.from(body, 'latin1').toString() }
}
const written = ({ status, headers = {}, body }: SaidThere): Buffer => {
  const text = body === undefined ? '' : JSON.stringify(body)
  const lines = Object.entries({
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    'content-length': String(Buffer.byteLength(text)),
    ...headers,
  }).map(([name, value]) => `${name}: ${value}\r\n`)
  return Buffer.from(`HTTP/1.1 ${status} Said\r\n${lines.join('')}\r\n${text}`)
}

class Line extends Duplex {
  readonly remoteAddress = PUBLIC
  host = ''
  #sent = ''
  readonly #answer: (sent: SentThere) => SaidThere
  constructor(answer: (sent: SentThere) => SaidThere) {
    super()
    this.#answer = answer
  }
  override _read(): void {}
  override _write(chunk: Buffer, _: string, done: () => void): void {
    this.#sent += chunk.toString('latin1')
    done()
    const request = whole(this.#sent)
    if (!request) return
    this.#sent = ''
    queueMicrotask(() => {
      if (this.destroyed) return
      const said = this.#answer({ host: this.host, ...request })
      if (!said.events) return void this.push(written(said))
      const send = (part: string | null) => {
        if (!this.destroyed) this.push(part)
      }
      send('HTTP/1.1 200 Said\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n')
      said.events(
        (message) => send(`event: message\ndata: ${JSON.stringify(message)}\n\n`),
        () => send(null),
      )
    })
  }
}

export class MadeUpServices {
  readonly sent: SentThere[] = []
  readonly gmail = new MadeUpGmail()
  /** Tests: says something else, or nothing special. */
  before: (sent: SentThere) => SaidThere | undefined = () => undefined
  /** Tests: a tool wants something else. */
  schemaOf: (tool: string) => object = schemaOf
  /** Seconds. */
  lasts = 3600
  /** Whether each refresh token works once and is replaced. */
  rotates = true
  /** What Google says to a renewal that holds one of these parts, as `invalid_scope`. */
  refuses: { scope?: string; resource?: string } = {}
  /** The scope Google says it gave at a renewal, whatever was asked. */
  gives: string | null = null
  /** Hosts that take no token, whoever made it. */
  readonly shut = new Set<string>()
  /** Greets everybody, and asks who comes only when somebody wants the tools. */
  asksLate = false
  /** The secret each client had at its first sign-in: another one is refused from then on. */
  readonly secrets = new Map<string, string>()
  readonly access = new Map<string, Given>()
  readonly refresh = new Map<string, Given>()
  readonly #codes = new Set<string>()
  readonly #clients = new Map<string, string>()

  readonly net: PinnedDeps = {
    ownAddresses: () => [],
    lookup: (name) =>
      HOSTS.has(name)
        ? Promise.resolve([{ address: PUBLIC }])
        : Promise.reject(new PinnedError('network')),
    connect: () => Promise.resolve(new Line((sent) => this.answer(sent))),
    secure: (socket, name) => {
      if (socket instanceof Line) socket.host = name
      return Promise.resolve(socket)
    },
  }

  answer(sent: SentThere): SaidThere {
    this.sent.push(sent)
    const said = this.before(sent)
    if (said) return said
    const [path = ''] = sent.path.split('?')
    if (path.startsWith('/.well-known/')) return this.#about(sent.host, path)
    if (path === '/register') return this.#register(sent)
    if (path === '/token') return this.#token(sent)
    if (path === '/revoke') {
      this.end(new URLSearchParams(sent.body).get('token') ?? '')
      return { status: 200 }
    }
    return path.startsWith('/mcp') ? this.#mcp(sent) : { status: 404 }
  }

  /** Ends a sign-in with all of its tokens, as the person can do at the service. */
  end(token: string): void {
    const over = this.refresh.get(token) ?? this.access.get(token)
    for (const tokens of [this.refresh, this.access])
      for (const [key, { family, issuer, clientId }] of tokens)
        // Google takes the permission from the client, with everything it ever got.
        if (
          family === over?.family ||
          (over?.issuer === GOOGLE && issuer === GOOGLE && clientId === over.clientId)
        )
          tokens.delete(key)
  }

  #about(host: string, path: string): SaidThere {
    if (path === '/.well-known/oauth-protected-resource/mcp' && !host.includes('google'))
      return {
        status: 200,
        body: {
          resource: `https://${host}/${host === ELSEWHERE_SERVICE ? '' : 'mcp'}`,
          authorization_servers: [`https://${host === ELSEWHERE_SERVICE ? OPEN_SERVICE : host}`],
          scopes_supported: ['tickets.read'],
        },
      }
    if (
      path !== '/.well-known/oauth-authorization-server' ||
      [GMAIL, CALENDAR, ELSEWHERE_SERVICE].includes(host)
    )
      return { status: 404 }
    const tokens = `https://${host === GOOGLE ? GOOGLE_TOKENS : host}`
    return {
      status: 200,
      body: {
        issuer: `https://${host}`,
        authorization_endpoint: `https://${host}/authorize`,
        token_endpoint: `${tokens}/token`,
        revocation_endpoint: `${tokens}/revoke`,
        ...(host === OPEN_SERVICE ? { registration_endpoint: `https://${host}/register` } : {}),
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        authorization_response_iss_parameter_supported: true,
      },
    }
  }

  #register({ body }: SentThere): SaidThere {
    const { redirect_uris: back } = JSON.parse(body) as { redirect_uris: string[] }
    const id = `made-up-client-${randomBytes(6).toString('hex')}`
    this.#clients.set(id, back[0] ?? '')
    return { status: 201, body: { client_id: id, redirect_uris: back } }
  }

  #give(given: Given, refresh: string | null, lasts = this.lasts): SaidThere {
    const access = `made-up-access-${randomBytes(16).toString('hex')}`
    this.access.set(access, given)
    return {
      status: 200,
      body: {
        ...{ access_token: access, token_type: 'Bearer', expires_in: lasts, scope: given.scope },
        ...(refresh === null ? {} : { refresh_token: refresh }),
      },
    }
  }
  #newRefresh(given: Given): string {
    const token = `made-up-refresh-${randomBytes(16).toString('hex')}`
    this.refresh.set(token, given)
    return token
  }
  #token({ host, body }: SentThere): SaidThere {
    const no = (error: string): SaidThere => ({ status: 400, body: { error } })
    const form = new URLSearchParams(body)
    const field = (name: string) => form.get(name) ?? ''
    const issuer = host === GOOGLE_TOKENS ? GOOGLE : host
    const secret = this.secrets.get(field('client_id'))
    if (secret !== undefined && secret !== field('client_secret')) return no('invalid_client')
    const resource = URL.canParse(field('resource')) ? new URL(field('resource')).host : ''
    if (field('grant_type') === 'refresh_token') {
      const old = this.refresh.get(field('refresh_token'))
      if (!old || old.issuer !== issuer || old.clientId !== field('client_id'))
        return no('invalid_grant')
      for (const part of ['scope', 'resource'] as const)
        if (issuer === GOOGLE && form.has(part) && this.refuses[part]) return no(this.refuses[part])
      const scope = (issuer === GOOGLE && this.gives) || field('scope') || old.scope
      if (issuer === GOOGLE && this.gives !== null)
        return this.#give({ ...old, scope, host: resource }, null)
      if (scope.split(' ').some((one) => !old.scope.split(' ').includes(one)))
        return no('invalid_scope')
      // Google keeps one refresh token for good.
      if (!this.rotates || issuer === GOOGLE)
        return this.#give({ ...old, scope, host: resource }, null)
      this.refresh.delete(field('refresh_token'))
      return this.#give({ ...old, scope, host: resource }, this.#newRefresh(old))
    }
    const code = field('code')
    if (this.#codes.has(code)) return no('invalid_grant')
    this.#codes.add(code)
    const [challenge, clientId, back, scope = '', ends] = JSON.parse(
      Buffer.from(code, 'base64url').toString(),
    ) as string[]
    const registered = this.#clients.get(clientId ?? '')
    if (
      challengeOf(field('code_verifier')) !== challenge ||
      clientId !== field('client_id') ||
      back !== field('redirect_uri') ||
      (registered !== undefined && registered !== back)
    )
      return no('invalid_grant')
    if (form.has('client_secret')) this.secrets.set(field('client_id'), field('client_secret'))
    const given: Given = {
      ...{ issuer, clientId: clientId ?? '', scope, host: resource },
      family: randomBytes(8).toString('hex'),
    }
    const refresh = this.#newRefresh(given)
    if (ends !== 'ends') return this.#give(given, refresh)
    this.refresh.delete(refresh)
    return this.#give(given, refresh, 1)
  }

  #mcp(sent: SentThere): SaidThere {
    const { host, method, headers, body } = sent
    const token = (headers['authorization'] ?? '').replace(/^Bearer /, '')
    const asked = method === 'POST' ? (JSON.parse(body) as Message) : null
    const known = this.access.get(token)
    const takes = known !== undefined && [host, ''].includes(known.host) && !this.shut.has(host)
    const early = this.asksLate && asked?.method !== 'tools/list' && asked?.method !== 'tools/call'
    if (!takes && !early)
      return {
        status: 401,
        headers: {
          'www-authenticate': `Bearer resource_metadata="https://${host}/.well-known/oauth-protected-resource/mcp"`,
        },
      }
    if (!asked) return { status: 200 }
    const fault = headerFault({ headers, message: JSON.parse(body) }, this.schemaOf)
    if (fault) return { status: 400, body: { jsonrpc: '2.0', id: asked.id, error: fault } }
    const mail = host === GMAIL ? this.gmail.answer(sent) : null
    if (mail) return mail
    const { id, params } = asked
    const reply = (result: unknown): SaidThere => ({
      status: 200,
      body: { jsonrpc: '2.0', id, result },
    })
    if (asked.method === 'initialize')
      return reply({ protocolVersion: params?.protocolVersion, capabilities: {} })
    if (asked.method === 'tools/list')
      return reply({
        tools: (TOOLS[host] ?? OWN_TOOLS).map(([name, description, readOnlyHint]) => ({
          ...{ name, description, annotations: { readOnlyHint } },
          inputSchema: this.schemaOf(name),
        })),
      })
    if (asked.method === 'tools/call')
      return reply({ content: [{ type: 'text', text: 'Made up.' }] })
    return { status: 202 }
  }
}
