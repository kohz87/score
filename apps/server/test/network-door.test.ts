import { once } from 'node:events'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { expect, test, vi } from 'vitest'
import { buildApp } from '../src/app.ts'
import { readCertificate, type DoorCertificate } from '../src/network-door/certificate.ts'
import { openDoorAt } from '../src/network-door/listener.ts'
import { STATUS_FILE, writeSettings } from '../src/network-door/settings.ts'
import { buildNetworkDoor } from '../src/start-server-network-door.ts'
import { loadConfig } from '../src/config.ts'
import {
  ask,
  certify,
  cleanup,
  folder,
  freePort,
  HOME,
  LOOPBACK,
  NAMED,
  OTHER,
  pairAt,
  pairHere,
  scoreWithDoor,
  web,
} from './network-door-helpers.ts'

const status = (home: string) =>
  existsSync(join(home, STATUS_FILE)) ? readFileSync(join(home, STATUS_FILE), 'utf8') : ''

test('without the setting nothing listens, and Score on this computer is as it was', async () => {
  const { app, home, isOpen } = await scoreWithDoor([], { certified: [HOME], present: [HOME] })
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(await isOpen(HOME)).toBe(false)
  expect(status(home)).toBe('')
  const cookie = await pairHere(app)
  expect(cookie).toMatch(/^score_session=/)
  const security = await app.inject({ url: '/api/session/security', headers: { cookie } })
  expect(security.json()).toMatchObject({ origins: [expect.stringMatching(/^http:/)] })
  expect((await app.inject('/')).body).not.toContain('data-score-transport')
  // No program of this computer needs an Origin, as before.
  const made = { method: 'POST', url: '/api/session/security/lock' } as const
  const plain = await app.inject({ ...made, headers: { cookie, 'x-score-client': 'web' } })
  expect(plain.statusCode).toBe(204)
})

test('remote mode has no second door', () => {
  const config = loadConfig({
    ...{ SCORE_REMOTE: '1', SCORE_PUBLIC_ORIGINS: 'https://score.lan:8741' },
    ...{ SCORE_TLS_CERT: '/tmp/none', SCORE_TLS_KEY: '/tmp/none' },
  })
  expect(buildNetworkDoor(config, true, () => undefined)).toBeUndefined()
})

test('each address has its own certificate, chosen by where the connection came in, without a server name', async () => {
  const { port, home, until } = await scoreWithDoor([HOME, OTHER, NAMED])
  await until(OTHER)
  const seen = await Promise.all([HOME, OTHER, NAMED].map((host) => ask(host, port, '/api/health')))
  expect(new Set(seen.map(({ fingerprint }) => fingerprint)).size).toBe(3)
  // A renewed one is used without a restart, and only there.
  certify(home, HOME)
  await vi.waitFor(
    async () =>
      expect((await ask(HOME, port, '/api/health')).fingerprint).not.toBe(seen[0]!.fingerprint),
    { timeout: 5_000 },
  )
  expect((await ask(OTHER, port, '/api/health')).fingerprint).toBe(seen[1]!.fingerprint)
  expect(status(home).match(/^Also open at /gm)).toHaveLength(3)
  expect(statSync(join(home, STATUS_FILE)).mode & 0o777).toBe(0o600)
})

test('a cookie counts only at the address that gave it', async () => {
  const { app, port } = await scoreWithDoor([HOME, OTHER])
  const [home, other, local] = [
    await pairAt(app, HOME, port),
    await pairAt(app, OTHER, port),
    await pairHere(app),
  ]
  const value = (cookie: string) => cookie.slice(cookie.indexOf('=') + 1)
  const at = async (host: string, cookie: string) =>
    (await ask(host, port, '/api/system', { headers: { cookie } })).status
  const here = async (cookie: string) =>
    (await app.inject({ url: '/api/session/security', headers: { cookie } })).statusCode
  expect([await at(HOME, home), await at(OTHER, other), await here(local)]).toEqual([200, 200, 200])
  for (const name of ['__Host-score_session', 'score_session']) {
    expect(await at(OTHER, `${name}=${value(home)}`)).toBe(401)
    expect(await at(HOME, `${name}=${value(other)}`)).toBe(401)
    expect(await at(HOME, `${name}=${value(local)}`)).toBe(401)
    expect(await here(`${name}=${value(home)}`)).toBe(401)
  }
  // Nor does the key that Score keeps, in any place a browser can put it.
  const { browsers } = app.pairing
  expect(browsers.call(app.pairing, undefined).length).toBe(2)
  for (const key of ['d00d00d00d00d00d'.padEnd(64, '0'), value(home)])
    expect(await here(`door_x=${key}; score_session=${key}`)).toBe(401)
})

test('a link is for one address, one browser and a short time; its cookie is for HTTPS alone', async () => {
  const { app, port } = await scoreWithDoor([HOME, OTHER])
  const pair = (host: string, token: string) =>
    ask(host, port, '/api/session/pair', {
      ...{ method: 'POST', headers: web(host, port), body: { token } },
    })
  const token = app.pairing.createToken(`https://${HOME}:${port}`)
  const own = app.pairing.createToken()
  expect((await pair(OTHER, token)).status).toBe(401)
  expect((await pair(HOME, own)).status).toBe(401)
  const local = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token },
  })
  expect(local.statusCode).toBe(401)
  const good = await pair(HOME, token)
  expect(good.status).toBe(204)
  expect(String(good.headers['set-cookie'])).toMatch(
    /^__Host-score_session=[\w-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure$/,
  )
  expect((await pair(HOME, token)).status).toBe(401)
})

test('guesses at the door are counted, as in remote mode', async () => {
  const { app, port } = await scoreWithDoor([HOME])
  const codes: number[] = []
  for (let i = 0; i < 25; i++)
    codes.push(
      (
        await ask(HOME, port, '/api/session/pair', {
          ...{ method: 'POST', headers: web(HOME, port), body: { token: 'x'.repeat(43) } },
        })
      ).status,
    )
  expect(codes.at(-1)).toBe(429)
  // This computer is never locked out by them.
  await pairHere(app)
})

test('browsers of the door are listed with their address and removed there, which ends their stream', async () => {
  const { app, port } = await scoreWithDoor([HOME, NAMED])
  const cookie = await pairAt(app, HOME, port)
  await pairAt(app, NAMED, port)
  const local = await pairHere(app)
  const list = app.pairing.browsers(local)
  expect(list.map(({ address }) => address).sort()).toEqual([
    `127.0.0.1 via ${HOME}:${port}`,
    `127.0.0.1 via ${NAMED}:${port}`,
  ])
  const stream = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const request = httpsRequest({
      ...{
        host: LOOPBACK[HOME],
        port,
        path: '/api/stream',
        agent: false,
        rejectUnauthorized: false,
      },
      headers: { host: `${HOME}:${port}`, cookie },
    })
    request.on('response', resolve).on('error', reject).end()
  })
  expect(stream.statusCode).toBe(200)
  expect(stream.headers['cache-control']).toBe('no-store')
  stream.on('error', () => undefined).resume()
  const ended = new Promise((resolve) => stream.on('close', resolve))
  const mine = list.find(({ address }) => address.includes(HOME))!
  app.pairing.revokeBrowser(mine.id)
  await ended
  expect((await ask(HOME, port, '/api/system', { headers: { cookie } })).status).toBe(401)
  expect(app.pairing.browsers(local)).toHaveLength(1)
  expect(app.pairing.isPaired(local)).toBe(true)
})

test('a page is told of its own address only; the computer’s own page of all', async () => {
  const { app, port } = await scoreWithDoor([HOME, NAMED])
  const cookie = await pairAt(app, HOME, port)
  const answer = await ask(HOME, port, '/api/session/security', { headers: { cookie } })
  expect(JSON.parse(answer.body)).toMatchObject({
    ...{ origins: [`https://${HOME}:${port}`], terminal: false },
  })
  const local = await pairHere(app)
  const security = await app.inject({ url: '/api/session/security', headers: { cookie: local } })
  expect(security.json().origins.slice(1).sort()).toEqual(
    [`https://${HOME}:${port}`, `https://${NAMED}:${port}`].sort(),
  )
  expect((await ask(HOME, port, '/')).body).toContain('data-score-transport="tls"')
})

test('a passkey can be asked for at the ts.net name, and is refused in words at a number', async () => {
  const { port } = await scoreWithDoor([HOME, NAMED])
  const options = (host: string) =>
    ask(host, port, '/api/session/passkey/authentication-options', {
      ...{ method: 'POST', headers: web(host, port) },
    })
  expect((await options(NAMED)).status).toBe(200)
  const refused = await options(HOME)
  expect(refused.status).toBe(409)
  expect(refused.body).toContain('Passkeys need a domain name')
})

test('what a browser of this computer may keep for an hour, one at the door may not keep', async () => {
  const app = buildApp({ config: loadConfig({}), logger: false })
  cleanup.push(() => app.close())
  app.get('/api/made-up', async (_request, reply) =>
    reply.header('cache-control', 'private, max-age=3600').send({}),
  )
  const home = folder()
  certify(home, HOME)
  const port = await freePort()
  const listener = await openDoorAt({
    ...{ address: LOOPBACK[HOME]!, port, origin: `https://${HOME}:${port}`, app, home },
    certificate: readCertificate(home, HOME, Date.now()) as DoorCertificate,
    ...{ ownAuthority: true, onError: () => undefined },
  })
  cleanup.push(() => listener.close())
  const cookie = await pairAt(app, HOME, port)
  const answer = await ask(HOME, port, '/api/made-up', { headers: { cookie } })
  expect(answer).toMatchObject({ status: 200, headers: { 'cache-control': 'no-store' } })
  const here = await app.inject('/api/made-up')
  expect(here.headers['cache-control']).toBe('private, max-age=3600')
})

test('a plugin’s key beside a pairing opens nothing', async () => {
  const { app, port } = await scoreWithDoor([HOME])
  const cookie = await pairAt(app, HOME, port)
  const headers = { cookie, authorization: `Bearer ${'x'.repeat(43)}` }
  expect((await ask(HOME, port, '/api/system', { headers })).status).toBe(401)
  expect((await ask(HOME, port, '/api/system', { headers: { cookie } })).status).toBe(200)
})

test('an upgrade gets a plain answer, paired or not, and no socket', async () => {
  const { app, port } = await scoreWithDoor([HOME])
  const cookie = await pairAt(app, HOME, port)
  const upgrade = async (path: string, extra = '') => {
    const socket = connect({ host: LOOPBACK[HOME]!, port, rejectUnauthorized: false })
    await once(socket, 'secureConnect')
    socket.write(
      `GET ${path} HTTP/1.1\r\nhost: ${HOME}:${port}\r\nconnection: Upgrade\r\nupgrade: websocket\r\norigin: https://${HOME}:${port}\r\nsec-websocket-version: 13\r\nsec-websocket-key: AAAAAAAAAAAAAAAAAAAAAA==\r\n${extra}\r\n`,
    )
    const [chunk] = (await once(socket, 'data')) as [Buffer]
    socket.destroy()
    return chunk.toString().split('\r\n')[0]
  }
  expect(await upgrade('/api/terminal/socket')).toContain(' 401 ')
  expect(await upgrade('/api/terminal/socket', `cookie: ${cookie}\r\n`)).toContain(' 404 ')
  // Spelled in another way it is only the app's page.
  expect(await upgrade('/%61pi/terminal/socket', `cookie: ${cookie}\r\n`)).toContain(' 200 ')
})

test('plain HTTP: where to go and the certificate at a home address, only the way at a ts.net name', async () => {
  const { port, home } = await scoreWithDoor([HOME, NAMED])
  writeFileSync(join(home, 'tls', 'ca.crt'), '-----BEGIN CERTIFICATE-----\nmade up\n')
  const plain = (host: string, path: string, headers = {}) =>
    ask(host, port, path, { plain: true, headers })
  const page = await plain(HOME, '/setup/https', { host: 'evil.example' })
  expect(page.status).toBe(200)
  expect(page.body).toContain(`https://${HOME}:${port}/`)
  expect(page.body).not.toContain('evil.example')
  expect((await plain(HOME, '/setup/https/score-ca.crt')).body).toContain('made up')
  expect(await plain(HOME, '/b')).toMatchObject({
    status: 308,
    headers: { location: '/setup/https' },
  })
  expect((await plain(HOME, '/api/session')).status).toBe(426)
  for (const path of ['/setup/https', '/setup/https/score-ca.crt', '/'])
    expect(await plain(NAMED, path)).toMatchObject({
      ...{ status: 308, body: '', headers: { location: `https://${NAMED}:${port}/` } },
    })
  expect((await plain(NAMED, '/api/session')).status).toBe(426)
})

test('an address that comes later opens later, goes and comes back, and never closes the others', async () => {
  const { app, home, port, here, until, isOpen } = await scoreWithDoor([HOME, NAMED], {
    present: [HOME],
  })
  expect(status(home)).toContain(`Not open at https://${NAMED}:${port}: Tailscale isn’t up`)
  const cookie = await pairAt(app, HOME, port)
  here.add(NAMED)
  await until(NAMED)
  here.delete(HOME)
  await until(HOME, false)
  expect(await isOpen(NAMED)).toBe(true)
  await vi.waitFor(() =>
    expect(status(home)).toContain(`Not open at https://${HOME}:${port}: this computer doesn’t`),
  )
  here.add(HOME)
  await until(HOME)
  // The same browser goes on.
  expect((await ask(HOME, port, '/api/system', { headers: { cookie } })).status).toBe(200)
})

test('a missing, foreign or taken thing keeps one address shut, says why, and Score runs', async () => {
  const { app, home, port, here, until } = await scoreWithDoor([HOME, OTHER], {
    ...{ certified: [], present: [] },
  })
  expect((await app.inject('/api/health')).statusCode).toBe(200)
  const says = (words: string) =>
    vi.waitFor(() => expect(status(home)).toContain(words), { timeout: 5_000 })
  await says(`${HOME}:${port}: it has no certificate yet. Run: scripts/score door home ${HOME}`)
  certify(home, HOME, 30, `IP:${OTHER}`)
  await says('its certificate is for something else')
  certify(home, HOME)
  await says('this computer doesn’t have that address now')
  here.add(HOME)
  await until(HOME)
  expect(status(home)).toContain(`Not open at https://${OTHER}:${port}`)
})

test('another program on the port: said plainly, and opened when it has gone', async () => {
  const { home, port, here, until } = await scoreWithDoor([HOME], { present: [] })
  const squatter = createServer()
  await new Promise<void>((resolve) => squatter.listen(port, LOOPBACK[HOME], resolve))
  here.add(HOME)
  await vi.waitFor(() => expect(status(home)).toContain(`another program has port ${port}`))
  await new Promise((resolve) => squatter.close(resolve))
  await until(HOME)
})

test('taken off or broken settings shut the door; stopping Score ends it and its word about it', async () => {
  const { home, port, until, close } = await scoreWithDoor([HOME])
  writeSettings(home, { port, hosts: [] })
  await until(HOME, false)
  expect(status(home)).toBe('')
  writeSettings(home, { port, hosts: [HOME] })
  await until(HOME)
  writeFileSync(join(home, 'network-door.json'), '{"port":8798,"hosts":["0.0.0.0"]}')
  await until(HOME, false)
  await vi.waitFor(() => expect(status(home)).toContain('The network door is shut'))
  writeSettings(home, { port, hosts: [HOME] })
  await until(HOME)
  await close()
  expect(status(home)).toBe('')
  await expect(ask(HOME, port, '/api/health')).rejects.toThrow()
})
