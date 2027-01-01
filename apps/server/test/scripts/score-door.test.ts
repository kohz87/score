import { X509Certificate } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'vitest'
import { readCertificate } from '../../src/network-door/certificate.ts'
import { namedCert, namedKey } from '../fixtures/tls.ts'
import { unlimited } from '../unlimited-authority.ts'
import { makeRig, score } from '../launcher-service-helpers.ts'

// `scripts/score door` and `pair <address>` (decision 280), with a made-up `tailscale` and a home of its own.
const launcher = fileURLToPath(new URL('../../../../scripts/score', import.meta.url))
const NAME = 'score-named.example.ts.net'
const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function rig() {
  const base = mkdtempSync(join(tmpdir(), 'score-door-'))
  homes.push(base)
  const home = join(base, 'home')
  const bin = join(base, 'bin')
  mkdirSync(bin)
  writeFileSync(join(base, 'made.crt'), namedCert)
  writeFileSync(join(base, 'made.key'), namedKey)
  writeFileSync(
    join(bin, 'tailscale'),
    `#!/usr/bin/env bash
case "$1" in
  status) echo '{"Self":{"DNSName":"${NAME}."}}' ;;
  cert) [[ -z "\${NO_CERT:-}" ]] || exit 1; cp "${base}/made.crt" "$3"; cp "${base}/made.key" "$5" ;;
  *) exit 9 ;;
esac
`,
    { mode: 0o755 },
  )
  const run = (args: string[], env: Record<string, string> = {}) => {
    const { status, stdout, stderr } = spawnSync(launcher, args, {
      env: {
        ...{ PATH: `${bin}:${process.env.PATH}`, HOME: base, SCORE_HOME: home },
        ...{ SCORE_SYSTEMD_USER_DIR: join(base, 'unit'), SCORE_CONFIG_DIR: join(base, 'cfg') },
        ...env,
      },
      encoding: 'utf8',
    })
    return { code: status, out: stdout, err: stderr }
  }
  const settings = () =>
    JSON.parse(readFileSync(join(home, 'network-door.json'), 'utf8')) as unknown
  return { home, run, settings }
}
const mode = (path: string) => statSync(path).mode & 0o777

test('door home makes the authority and a certificate for that address alone, and says what to compare', () => {
  const { home, run, settings } = rig()
  expect(run(['door']).out).toContain('The network door is off')
  const made = run(['door', 'home', '192.168.1.20'])
  expect(made.code, made.err).toBe(0)
  expect(made.out).toContain('Score opens at https://192.168.1.20:8798')
  expect(made.out).toContain('scripts/score password')
  expect(settings()).toEqual({ port: 8798, hosts: ['192.168.1.20'] })
  const door = join(home, 'tls', 'door', '192.168.1.20')
  for (const key of [`${door}.key`, join(home, 'tls', 'ca.key'), join(home, 'network-door.json')])
    expect(mode(key), key).toBe(0o600)
  const authority = new X509Certificate(readFileSync(join(home, 'tls', 'ca.crt')))
  const certificate = new X509Certificate(readFileSync(`${door}.crt`))
  expect(certificate.verify(authority.publicKey)).toBe(true)
  expect(certificate.subjectAltName).toBe('IP Address:192.168.1.20')
  expect(readCertificate(home, '192.168.1.20', Date.now())).toHaveProperty('until')
  // What local and remote mode serve is not made or touched.
  expect(existsSync(join(home, 'tls', 'server.crt'))).toBe(false)
  const shown = run(['door'])
  expect(shown.out).toContain(authority.fingerprint256)
  expect(shown.out).toContain(authority.fingerprint)
  // A second address keeps the authority, so nobody installs it twice.
  expect(run(['door', 'home', 'fd00::1']).code).toBe(0)
  expect(new X509Certificate(readFileSync(join(home, 'tls', 'ca.crt'))).fingerprint256).toBe(
    authority.fingerprint256,
  )
  expect(readCertificate(home, 'fd00::1', Date.now())).toHaveProperty('until')
  // A new authority signs them all again.
  expect(run(['tls', '--new-ca']).code).toBe(0)
  const next = new X509Certificate(readFileSync(join(home, 'tls', 'ca.crt')))
  expect(next.fingerprint256).not.toBe(authority.fingerprint256)
  for (const name of ['192.168.1.20', 'fd00--1'])
    expect(
      new X509Certificate(readFileSync(join(home, 'tls', 'door', `${name}.crt`))).verify(
        next.publicKey,
      ),
      name,
    ).toBe(true)
  expect(run(['door', 'off', '192.168.1.20']).code).toBe(0)
  expect(settings()).toEqual({ port: 8798, hosts: ['fd00::1'] })
  expect(run(['door', 'port', '8799']).code).toBe(0)
  expect(run(['door', 'off']).code).toBe(0)
  expect(settings()).toEqual({ port: 8799, hosts: [] })
}, 60_000)

test('with an authority from before the limits no home address is opened, and door says what to do', () => {
  const { home, run, settings } = rig()
  mkdirSync(join(home, 'tls'), { recursive: true })
  unlimited(join(home, 'tls'))
  const before = readFileSync(join(home, 'tls', 'ca.crt'), 'utf8')
  const refused = run(['door', 'home', '192.168.1.20'])
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('scripts/score tls --new-ca')
  expect(existsSync(join(home, 'network-door.json'))).toBe(false)
  expect(existsSync(join(home, 'tls', 'door', '192.168.1.20.crt'))).toBe(false)
  expect(readFileSync(join(home, 'tls', 'ca.crt'), 'utf8')).toBe(before)
  // At a ts.net name it has no part, but the word about it is said there too.
  expect(run(['door', 'tailscale']).code).toBe(0)
  expect(run(['door']).out).toContain('scripts/score tls --new-ca')
  expect(run(['tls', '--new-ca']).code).toBe(0)
  const opened = run(['door', 'home', '192.168.1.20'])
  expect(opened.code, opened.err).toBe(0)
  expect(run(['door']).out).not.toContain('--new-ca')
  expect(settings()).toEqual({ port: 8798, hosts: [NAME, '192.168.1.20'] })
}, 60_000)

test('door refuses every address that isn’t for it, and writes nothing', () => {
  const { home, run } = rig()
  for (const host of [
    '0.0.0.0',
    '::',
    '8.8.8.8',
    '127.0.0.1',
    '100.101.102.103',
    'x; touch y',
    '../x',
  ]) {
    const answer = run(['door', 'home', host])
    expect(answer.code, host).toBe(1)
    expect(answer.err.length).toBeGreaterThan(10)
  }
  for (const port of ['8795', '80', 'x', '']) expect(run(['door', 'port', port]).code).toBe(1)
  expect(run(['door', 'public']).code).toBe(2)
  expect(existsSync(join(home, 'network-door.json'))).toBe(false)
  expect(existsSync(join(home, 'tls', 'door'))).toBe(false)
}, 60_000)

test('door tailscale opens at the name only when there is a certificate for it', () => {
  const { home, run, settings } = rig()
  expect(run(['door', 'tailscale'], { NO_CERT: '1' }).code).toBe(1)
  expect(existsSync(join(home, 'network-door.json'))).toBe(false)
  const made = run(['door', 'tailscale'])
  expect(made.code, made.err).toBe(0)
  expect(made.out).toContain(`https://${NAME}:8798`)
  expect(settings()).toEqual({ port: 8798, hosts: [NAME] })
  expect(mode(join(home, 'tls', 'tailscale', `${NAME}.key`))).toBe(0o600)
  expect(existsSync(join(home, 'tls', 'ca.key'))).toBe(false)
}, 60_000)

// In place of Score: answers the signal as it does, and says where else it is open.
const ANSWERS = `
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const home = process.env.SCORE_HOME
const link = (text) => writeFileSync(home + '/pair-link', text + '\\n', { mode: 0o600 })
writeFileSync(home + '/network-door.status', 'Also open at https://192.168.1.20:8798\\n')
process.on('SIGUSR2', () => {
  const asked = existsSync(home + '/pair-for') ? readFileSync(home + '/pair-for', 'utf8').trim() : ''
  link(asked === '8.8.8.8' ? '! There is no door at 8.8.8.8.' : 'https://' + (asked || 'own') + '/pair#TOKEN')
})
link('https://own/pair#FIRST')
console.log('Pair this browser: (withheld)')
process.on('SIGTERM', () => process.exit(0))
setInterval(() => {}, 1000)
`

test('status and pair say where else Score is open; pair <address> gives that link or the reason', async () => {
  const fake = makeRig()
  writeFileSync(join(fake.root, 'scripts/start.mjs'), ANSWERS)
  const env = { SCORE_MODE: 'fake', SCORE_NO_SERVICE_PROMPT: '1' }
  expect((await score(fake, ['start'], env)).code).toBe(0)
  const also = 'Also open at https://192.168.1.20:8798'
  expect((await score(fake, ['status'])).out).toContain(also)
  const own = await score(fake, ['pair'])
  expect(own.out).toContain('Pair this browser: https://own/pair#TOKEN')
  expect(own.out).toContain(also)
  const family = await score(fake, ['pair', '192.168.1.20'])
  expect(family.out).toContain('https://192.168.1.20/pair#TOKEN')
  expect(family.out).toContain('everything in Score that you can')
  // The next plain one is for this computer again.
  expect((await score(fake, ['pair'])).out).toContain('https://own/pair#TOKEN')
  const refused = await score(fake, ['pair', '8.8.8.8'])
  expect(refused).toMatchObject({ code: 1, err: 'There is no door at 8.8.8.8.\n' })
  await score(fake, ['stop'])
}, 60_000)
