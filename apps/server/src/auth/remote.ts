import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Config } from '../config.ts'
import { HttpError } from '../errors.ts'
import { hostKind } from '../network-door/settings.ts'
import { doorCookie, readCookie, SESSION_COOKIE, sessionCookie } from './cookies.ts'
import { hostOf, passageOf } from './door-passage.ts'
import { requirePaired } from './human.ts'

const publicRoutes = new Set([
  'POST /api/session/pair',
  'GET /api/session',
  // Passkey sign-in (5.28): options, then the assertion; both are rate limited and single-use.
  'POST /api/session/passkey/authentication-options',
  'POST /api/session/passkey/authentication',
  'GET /api/health',
  // The HTTPS setup guide and the public CA certificate (never the key).
  'GET /setup/https',
  'GET /setup/https/score-ca.crt',
])

// Share links (PLAN 5.26): the one public, token-guarded page and its images. GET only; the route answers every
// failure with the same static page.
const SHARE_PATH = /^\/s\/[A-Za-z0-9_-]{1,64}(?:\/media\/\d{1,4})?$/
/** PLAN 11.1d: an outside app's webhook call; its Standard Webhooks signature is what authenticates it. */
export const HOOK_PATH = /^\/hooks\/trg_[a-f0-9]{24}$/
/** RT.U3-16: the app asks how its work is doing, signed the same way. */
export const HOOK_WORK_PATH = /^\/hooks\/trg_[a-f0-9]{24}\/work\/[A-Za-z0-9_-]{1,64}$/

/** What no browser finds through the network door, whoever it is: doors of other programs, and a shell. */
const NOT_THERE = ['/bridge', '/hooks', '/api/terminal']
/** Phones get a key that lasts, and a port to the internet. That is decided at home, and not where the computer was shared through Tailscale. */
const PHONES = '/api/settings/devices'

const under = (path: string, root: string): boolean => path === root || path.startsWith(`${root}/`)

/** Remote mode's rules for every request that came from outside: in remote mode all, else those of the network door. */
export function registerRemoteGuard(
  app: FastifyInstance,
  config: Config,
  assets: ReadonlySet<string>,
): void {
  const authorities = new Set(config.remote?.origins.map(hostOf))
  const checkLocal = localHostCheck(config)
  /** Requests that need no pairing, as it was decided when they began. */
  const open = new WeakSet<object>()
  // Handlers may set their own cache policy (media: private, 1 h); remote responses must never outlive the session.
  app.addHook('onSend', async (request, reply, payload) => {
    if (config.remote || passageOf(request)) reply.header('cache-control', 'no-store')
    return payload
  })
  app.addHook('onRequest', async (request, reply) => {
    const door = passageOf(request)
    if (!door && !config.remote) return checkLocal(request)
    reply.header('cache-control', 'no-store')
    const { host } = request.headers
    if (!host || !(door ? host === hostOf(door.origin) : authorities.has(host)))
      throw new HttpError(403, 'forbidden', 'Score doesn’t accept requests for this host name.')
    const path = request.url.split('?', 1)[0]!
    // The route that will answer decides what is a page of the app, not how the address is spelled: only the app's own page
    // (and nothing at all) may be had without a pairing, whatever route is added later.
    const route = request.routeOptions.url
    const isPage = route === undefined || route === '/*'
    // Match raw paths exactly: encoded aliases and Fastify's automatic HEAD routes are private.
    if (
      publicRoutes.has(`${request.method} ${path}`) ||
      (!door && isOpenToOthers(request.method, path)) ||
      (request.method === 'GET' && (assets.has(path) || (isPage && isAppPath(path))))
    ) {
      open.add(request.raw)
      return
    }
    if (!app.pairing.isPaired(request.headers.cookie))
      throw new HttpError(
        401,
        'not_paired',
        'Pair this browser to use Score. Open the pairing link shown in the server terminal.',
      )
    if (door) refuseAtDoor(route ?? path, door.origin)
    if (path !== '/api/stream') app.pairing.touch(request.headers.cookie, request.ip, door?.origin)
    // Session routes set their own cookie (sign out clears it); everything else keeps the cookie as long as the session.
    // The stream hijacks its response and never sends this header, so it must not consume the refresh.
    if (!path.startsWith('/api/session') && path !== '/api/stream') {
      const maxAge = app.pairing.cookieRefresh(request.headers.cookie)
      const id = door ? door.sessionId : readCookie(request.headers.cookie, SESSION_COOKIE)
      if (maxAge !== undefined && id)
        reply.header(
          'set-cookie',
          door
            ? doorCookie(id, maxAge)
            : sessionCookie(id, maxAge, Boolean(config.remote?.tlsCert)),
        )
    }
  })
  // Asked again once the body is there: that can take minutes, and the browser may have been removed in them. Every route reads
  // its body before this (a parser of its own included), and one that took it as a stream would fail the test of this.
  app.addHook('preHandler', async (request) => {
    if ((config.remote || passageOf(request)) && !open.has(request.raw))
      requirePaired(app.pairing, request.headers.cookie)
  })
}

/** In remote mode also without a pairing: a shared page by its token, a trigger's call by its signature. */
function isOpenToOthers(method: string, path: string): boolean {
  return (
    (method === 'GET' && (SHARE_PATH.test(path) || HOOK_WORK_PATH.test(path))) ||
    (method === 'POST' && HOOK_PATH.test(path))
  )
}

/** `route` is the one that would answer, so an address spelled in another way is the same here. */
function refuseAtDoor(route: string, origin: string): void {
  if (NOT_THERE.some((root) => under(route, root)))
    throw new HttpError(404, 'not_found', 'This isn’t available at this address.')
  if (under(route, PHONES) && !isHome(origin))
    throw new HttpError(
      403,
      'forbidden',
      'Phones are linked and removed on the computer that Score runs on, or at its home address, not at this one.',
    )
}

/** The brackets of an IPv6 address belong to the address line, not to the address. */
const isHome = (origin: string): boolean =>
  hostKind(new URL(origin).hostname.replace(/^\[|\]$/g, '')) === 'home'

const loopbackOn = (host: string, port: number): boolean =>
  ['127.0.0.1', 'localhost', '[::1]'].some((name) => host === `${name}:${port}`)

// Local mode answers only requests addressed to a loopback name on one of its own ports (the server's, and the dev web
// server's that proxies to it), reads included: a page reaching this port through DNS rebinding carries its own name.
function localHostCheck(config: Config): (request: FastifyRequest) => void {
  const web = new URL(config.webOrigin)
  const ports = new Set([
    String(config.port),
    web.port || (web.protocol === 'https:' ? '443' : '80'),
  ])
  const authorities = new Set<string>([web.host])
  for (const name of ['127.0.0.1', 'localhost', '[::1]'])
    for (const port of ports) authorities.add(`${name}:${port}`)
  if (!['0.0.0.0', '::', ''].includes(config.host))
    authorities.add(
      `${config.host.includes(':') ? `[${config.host}]` : config.host}:${config.port}`,
    )
  return (request) => {
    const host = (request.headers.host ?? '').toLowerCase()
    // The socket's own port counts too: whatever port this listener really bound is, by definition, its own.
    const bound = request.socket.localPort
    if (!authorities.has(host) && !(bound !== undefined && loopbackOn(host, bound)))
      throw new HttpError(403, 'forbidden', 'Score doesn’t accept requests for this host name.')
  }
}

// In-app paths (/b, /chat/…) get the same public index.html as "/", so an unpaired browser opening a bookmark sees
// the pairing screen instead of a JSON error. API, bridge and file-like paths stay private.
function isAppPath(path: string): boolean {
  // Knowledge deep links end in .md and may hold encoded spaces.
  if (path.startsWith('/knowledge/')) return !path.includes('..') && !/%2e/i.test(path)
  return (
    !path.startsWith('/api/') &&
    !path.startsWith('/bridge/') &&
    !/\.[a-z0-9]+$/i.test(path) &&
    !path.includes('%') &&
    !path.includes('..')
  )
}
