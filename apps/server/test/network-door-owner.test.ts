import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { PASSWORD } from './remote-helpers.ts'
import { askedPairingLink } from '../src/start-server-network-door.ts'
import { readCertificate } from '../src/network-door/certificate.ts'
import { STATUS_FILE, writeSettings } from '../src/network-door/settings.ts'
import {
  ask,
  authorize,
  certify,
  folder,
  freePort,
  HOME,
  NAMED,
  pairAt,
  pairHere,
  scoreWithDoor,
  web,
} from './network-door-helpers.ts'

// What stays with the owner at Score's own computer, and what the door refuses to open with (decision 280).

test('the first security password is never set through a door, and no link for a door is made before it', async () => {
  const { server, app, home, port } = await scoreWithDoor([HOME])
  const cookie = await pairAt(app, HOME, port)
  const url = '/api/session/security/password'
  const put = (body: object) =>
    ask(HOME, port, url, { method: 'PUT', headers: { ...web(HOME, port), cookie }, body })
  const link = () => {
    writeFileSync(join(home, 'pair-for'), HOME)
    return askedPairingLink(home, 'http://127.0.0.1:1', server)
  }
  const refused = await put({ password: PASSWORD })
  expect(refused.status).toBe(403)
  expect(JSON.parse(refused.body)).toMatchObject({
    error: { code: 'host_only', message: expect.stringContaining('scripts/score password') },
  })
  expect(link()).toMatch(/^! .*scripts\/score password$/)
  const local = await pairHere(app)
  const set = await app.inject({
    ...{ method: 'PUT', url, payload: { password: PASSWORD } },
    headers: { cookie: local, 'x-score-client': 'web' },
  })
  expect(set.statusCode).toBe(204)
  expect(link()).toMatch(/^https:.*\/pair#[\w-]{43}$/)
  // Once it is there, whoever knows it can change it anywhere.
  expect((await put({ password: 'another password' })).status).toBe(403)
  expect((await put({ password: 'another password', current: PASSWORD })).status).toBe(204)
})

test('an authority without limits opens no home address, and says what to do; ts.net names need none', () => {
  const home = folder()
  authorize(home, false)
  certify(home, HOME)
  certify(home, NAMED)
  const now = Date.now()
  expect(readCertificate(home, HOME, now)).toEqual({ problem: expect.stringContaining('scripts/score tls --new-ca') }) // prettier-ignore
  expect(readCertificate(home, NAMED, now)).not.toHaveProperty('problem')
  // Each of the limits is asked for.
  for (const one of [
    'permitted;email:nobody.invalid,',
    'permitted;dirName:holder,',
    'extendedKeyUsage=serverAuth\n',
    'critical,permitted;email',
  ]) {
    // prettier-ignore
    authorize(home, true, one === 'critical,permitted;email' ? /critical,(?=permitted;email)/ : one)
    expect(readCertificate(home, HOME, now), one).toEqual({ problem: expect.stringContaining('--new-ca') }) // prettier-ignore
  }
  // A new authority alone isn't enough: the certificate has to be its own.
  authorize(home)
  expect(readCertificate(home, HOME, now)).toEqual({ problem: expect.stringContaining('another authority') }) // prettier-ignore
  certify(home, HOME)
  const good = readCertificate(home, HOME, now)
  expect(good).toHaveProperty('until')
  // What was read before doesn't hide an authority that was put back.
  authorize(home, false)
  expect(readCertificate(home, HOME, now, good as never)).toHaveProperty('problem')
})

test('the door and the door for phones never have the same port, whichever came first', async () => {
  const { app, home, port, until } = await scoreWithDoor([HOME])
  const phones = app.phoneDoor!
  expect(() => phones.setAddress({ port, outside: null })).toThrow('Another part of Score')
  const theirs = await freePort()
  phones.setAddress({ port: theirs, outside: null })
  writeSettings(home, { port: theirs, hosts: [HOME] })
  const status = () => (existsSync(join(home, STATUS_FILE)) ? readFileSync(join(home, STATUS_FILE), 'utf8') : '') // prettier-ignore
  await vi.waitFor(() => expect(status()).toContain('the door for phones has port'), {
    timeout: 5_000,
  })
  await expect(ask(HOME, theirs, '/api/health')).rejects.toThrow()
  // The old one is free again, for the phones too.
  phones.setAddress({ port, outside: null })
  await until(HOME, false).catch(() => undefined)
  await vi.waitFor(async () => expect((await ask(HOME, theirs, '/api/health')).status).toBe(200), {
    timeout: 5_000,
  })
})
