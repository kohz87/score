import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'vitest'
import { unlimited } from '../unlimited-authority.ts'

const launcher = fileURLToPath(new URL('../../../../scripts/score', import.meta.url))
const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function tls(home: string, args: string[] = [], env: Record<string, string> = {}) {
  return execFileSync(launcher, ['tls', ...args], {
    env: { PATH: process.env.PATH!, HOME: home, SCORE_HOME: home, ...env },
    encoding: 'utf8',
  })
}
const mode = (path: string) => statSync(path).mode & 0o777
const x509 = (path: string) =>
  execFileSync('openssl', ['x509', '-in', path, '-noout', '-text'], { encoding: 'utf8' })
const fingerprint = (path: string) =>
  execFileSync('openssl', ['x509', '-in', path, '-noout', '-fingerprint', '-sha256'], {
    encoding: 'utf8',
  })

test('score tls creates a CA and a server certificate with the right names, modes and extensions', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
  homes.push(home)
  const output = tls(home, [], {
    SCORE_HOST: '192.168.1.20',
    SCORE_PUBLIC_ORIGINS: 'https://score.lan:8741',
  })
  const dir = join(home, 'tls')
  expect(output).toContain(dir)
  expect(mode(dir)).toBe(0o700)
  expect(mode(join(dir, 'ca.key'))).toBe(0o600)
  expect(mode(join(dir, 'server.key'))).toBe(0o600)

  const ca = x509(join(dir, 'ca.crt'))
  expect(ca).toMatch(/Subject: CN\s*=\s*Score local CA \(/)
  expect(ca).toContain('CA:TRUE')
  expect(ca).toMatch(/Certificate Sign, CRL Sign/)
  expect(ca).toMatch(/Not After : /)

  const server = x509(join(dir, 'server.crt'))
  expect(server).toContain('IP Address:192.168.1.20')
  expect(server).toContain('DNS:score.lan')
  expect(server).toContain('DNS:localhost')
  expect(server).toContain('IP Address:127.0.0.1')
  expect(server).toContain('TLS Web Server Authentication')
  expect(server).toContain('CA:FALSE')
  const days =
    (Date.parse(/Not After : (.*)/.exec(server)![1]!) -
      Date.parse(/Not Before: (.*)/.exec(server)![1]!)) /
    86_400_000
  expect(Math.round(days)).toBe(825)
  execFileSync('openssl', ['verify', '-CAfile', join(dir, 'ca.crt'), join(dir, 'server.crt')])
  // The public file really is only a certificate.
  expect(readFileSync(join(dir, 'ca.crt'), 'utf8')).not.toContain('PRIVATE KEY')
})

test('a second run keeps the CA and re-issues the server certificate; --new-ca replaces both', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
  homes.push(home)
  const dir = join(home, 'tls')
  tls(home, [], { SCORE_HOST: '10.0.0.5' })
  const ca = fingerprint(join(dir, 'ca.crt'))
  const server = fingerprint(join(dir, 'server.crt'))
  tls(home, [], { SCORE_HOST: '10.0.0.6' })
  expect(fingerprint(join(dir, 'ca.crt'))).toBe(ca)
  expect(fingerprint(join(dir, 'server.crt'))).not.toBe(server)
  expect(x509(join(dir, 'server.crt'))).toContain('IP Address:10.0.0.6')
  execFileSync('openssl', ['verify', '-CAfile', join(dir, 'ca.crt'), join(dir, 'server.crt')])
  tls(home, ['--new-ca'], { SCORE_HOST: '10.0.0.6' })
  expect(fingerprint(join(dir, 'ca.crt'))).not.toBe(ca)
  execFileSync('openssl', ['verify', '-CAfile', join(dir, 'ca.crt'), join(dir, 'server.crt')])
  expect(mode(join(dir, 'ca.key'))).toBe(0o600)
})

/** What an OpenSSL client says to a certificate for `names` that somebody signed with the authority's stolen key. */
function forged(
  home: string,
  names: string,
  extra: string[] = [],
  { holder = '/CN=Score server', purpose = 'sslserver' } = {},
): boolean {
  const dir = join(home, 'tls')
  const out = join(home, 'forged.crt')
  const ec = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes']
  const signed = ['-CA', join(dir, 'ca.crt'), '-CAkey', join(dir, 'ca.key'), '-subj', holder]
  const san = names ? ['-addext', `subjectAltName=${names}`] : []
  execFileSync(
    'openssl',
    ['req', '-x509', ...ec, ...signed, ...san, ...extra, '-keyout', `${out}.key`, '-out', out],
    { stdio: 'ignore' },
  )
  const { status } = spawnSync('openssl', ['verify', '-purpose', purpose, '-CAfile', join(dir, 'ca.crt'), out]) // prettier-ignore
  return status === 0
}

test('the authority counts for home addresses and the names it was made for, and for no website', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
  homes.push(home)
  tls(home, [], {
    SCORE_HOST: '203.0.113.7',
    SCORE_PUBLIC_ORIGINS: 'https://score.example.org:8741,https://[2001:db8::7]:8741',
  })
  const ca = x509(join(home, 'tls', 'ca.crt'))
  expect(ca).toContain('X509v3 Name Constraints: critical')
  expect(ca).toContain('CA:TRUE, pathlen:0')
  const leaf = ['-addext', 'basicConstraints=critical,CA:FALSE']
  const mine = ['192.168.1.20', '10.9.8.7', '172.16.0.1', '172.31.255.254', '100.64.0.1']
  for (const one of [...mine, '100.127.0.1', '127.0.0.1', '::1', 'fd00::1', 'fc00::1'])
    expect(forged(home, `IP:${one}`, leaf), one).toBe(true)
  for (const one of ['203.0.113.7', '2001:db8::7'])
    expect(forged(home, `IP:${one}`, leaf)).toBe(true)
  for (const one of ['localhost', 'score.lan', 'box.local', 'score.example.org'])
    expect(forged(home, `DNS:${one}`, leaf), one).toBe(true)
  const foreign = [
    '8.8.8.8',
    '172.32.0.1',
    '172.15.0.1',
    '192.169.0.1',
    '100.63.0.1',
    '100.128.0.1',
  ]
  for (const one of [...foreign, '11.0.0.1', '203.0.113.8', '::2', '2001:db8::8', 'fe80::1'])
    expect(forged(home, `IP:${one}`, leaf), one).toBe(false)
  for (const one of [
    'www.example.com',
    'example.org',
    'box.example.ts.net',
    'local.example.com',
    '*.com',
  ])
    expect(forged(home, `DNS:${one}`, leaf), one).toBe(false)
  // One good name doesn't cover a bad one.
  expect(forged(home, 'IP:192.168.1.20,DNS:www.example.com', leaf)).toBe(false)
  // Nor can it make another authority: that one's certificates are refused, by pathlen.
  expect(intermediate(home)).toBe(false)
  // Asked to sign for something else, it says so and the files in use stay.
  const before = fingerprint(join(home, 'tls', 'server.crt'))
  const other = { SCORE_HOST: '192.168.1.20', SCORE_PUBLIC_ORIGINS: 'https://other.example.org' }
  expect(() => tls(home, [], other)).toThrow(/scripts\/score tls --new-ca/)
  expect(fingerprint(join(home, 'tls', 'server.crt'))).toBe(before)
  tls(home, ['--new-ca'], other)
  expect(x509(join(home, 'tls', 'server.crt'))).toContain('DNS:other.example.org')
}, 60_000)

test('the authority signs for servers alone: no program, no mail, no person, and nobody else’s name', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
  homes.push(home)
  const NAME = 'score-named.example.ts.net'
  const env = { SCORE_HOST: '192.168.1.20', SCORE_PUBLIC_ORIGINS: `https://${NAME}:8741` }
  const before = () => x509(join(home, 'tls', 'ca.crt'))
  tls(home, [], env)
  expect(before()).toContain('TLS Web Server Authentication')
  const usage = (name: string) => [
    ...['-addext', 'basicConstraints=critical,CA:FALSE', '-addext', `extendedKeyUsage=${name}`],
    ...['-addext', 'keyUsage=critical,digitalSignature'],
  ]
  // What it is for, also at a name that remote mode was given.
  for (const names of ['IP:192.168.1.20', `DNS:${NAME}`])
    expect(forged(home, names, usage('serverAuth')), names).toBe(true)
  for (const holder of [
    '/CN=Big Software Ltd',
    '/O=Big Software Ltd/CN=Score server',
    '/CN=Score server/O=Bank',
  ])
    expect(forged(home, 'IP:192.168.1.20', usage('serverAuth'), { holder }), holder).toBe(
      holder === '/CN=Score server/O=Bank',
    )
  const kinds = [
    ['codesign', 'codeSigning'],
    ['smimesign', 'emailProtection'],
    ['sslclient', 'clientAuth'],
  ]
  for (const [purpose, name] of kinds)
    for (const holder of ['/CN=Score server', '/CN=Big Software Ltd'])
      for (const names of ['', 'email:boss@bank.example', 'IP:192.168.1.20']) {
        const good = forged(home, names, usage(name!), { holder, purpose: purpose! })
        // OpenSSL doesn't ask an authority whether it is for programs: "Score server" is the one name left there (threats note).
        const isLeft = purpose === 'codesign' && holder === '/CN=Score server' && !/@/.test(names)
        expect(good, `${purpose} ${holder} ${names}`).toBe(isLeft)
      }
  // Each limit stands for itself: the address is refused for a server too.
  for (const mail of ['boss@bank.example', 'a@home.arpa'])
    expect(forged(home, `email:${mail}`, usage('serverAuth'))).toBe(false)
  const mine = { holder: '/CN=Score server/emailAddress=boss@bank.example' }
  expect(forged(home, 'IP:192.168.1.20', usage('serverAuth'), mine)).toBe(false)
}, 60_000)

/** Whether a certificate for a home address counts that an authority under Score's has signed. */
function intermediate(home: string): boolean {
  const at = (name: string) => join(home, name)
  const make = (args: string[]) =>
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
        ...args,
      ],
      { stdio: 'ignore' },
    )
  make([
    ...[
      '-CA',
      join(home, 'tls', 'ca.crt'),
      '-CAkey',
      join(home, 'tls', 'ca.key'),
      '-subj',
      '/CN=sub',
    ],
    ...[
      '-addext',
      'basicConstraints=critical,CA:TRUE',
      '-keyout',
      at('sub.key'),
      '-out',
      at('sub.crt'),
    ],
  ])
  make([
    ...['-CA', at('sub.crt'), '-CAkey', at('sub.key'), '-subj', '/CN=leaf'],
    ...[
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'subjectAltName=IP:192.168.1.20',
    ],
    ...['-keyout', at('leaf.key'), '-out', at('leaf.crt')],
  ])
  const root = join(home, 'tls', 'ca.crt')
  const { status } = spawnSync('openssl', ['verify', '-CAfile', root, '-untrusted', at('sub.crt'), at('leaf.crt')]) // prettier-ignore
  return status === 0
}

test.each([
  ['without any', []],
  [
    'that count for websites alone',
    ['-addext', 'nameConstraints=critical,permitted;IP:0.0.0.0/0.0.0.0'],
  ],
])(
  'an authority from before the limits is kept and goes on signing, with a word to replace it (%s)',
  (_, extra) => {
    const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
    homes.push(home)
    const dir = join(home, 'tls')
    mkdirSync(dir)
    unlimited(dir, extra)
    const before = fingerprint(join(dir, 'ca.crt'))
    const run = spawnSync(launcher, ['tls'], {
      env: { PATH: process.env.PATH!, HOME: home, SCORE_HOME: home, SCORE_HOST: '198.51.100.4' },
      encoding: 'utf8',
    })
    expect(run.status, run.stderr).toBe(0)
    expect(run.stderr).toContain('scripts/score tls --new-ca')
    expect(fingerprint(join(dir, 'ca.crt'))).toBe(before)
    execFileSync('openssl', ['verify', '-CAfile', join(dir, 'ca.crt'), join(dir, 'server.crt')])
  },
)

test('score tls with an unknown option fails and writes nothing', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
  homes.push(home)
  expect(() => tls(home, ['--bogus'])).toThrow()
  expect(existsSync(join(home, 'tls', 'server.crt'))).toBe(false)
})

test('named certificates are enabled even when every name is already a listed origin', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-tls-'))
  homes.push(home)
  const dir = join(home, 'tls', 'tailscale')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'box.tail1234.ts.net.crt'), 'x')
  writeFileSync(join(dir, 'box.tail1234.ts.net.key'), 'x')
  // The launcher without its command dispatch, so use_named_tls can run on its own.
  const body = readFileSync(launcher, 'utf8').split('\ncase "${1:-}" in')[0]!
  const harness = join(home, 'harness.sh')
  writeFileSync(
    harness,
    `${body}\nuse_named_tls\nprintf '%s|%s' "\${SCORE_TLS_NAMES_DIR:-UNSET}" "$SCORE_PUBLIC_ORIGINS"`,
  )
  const out = execFileSync('bash', [harness], {
    env: {
      PATH: process.env.PATH!,
      HOME: home,
      SCORE_HOME: home,
      SCORE_REMOTE: '1',
      SCORE_TLS_CERT: '/x',
      SCORE_PORT: '8741',
      SCORE_PUBLIC_ORIGINS: 'https://192.168.1.2:8741,https://box.tail1234.ts.net:8741',
    },
    encoding: 'utf8',
  })
  expect(out).toBe(`${dir}|https://192.168.1.2:8741,https://box.tail1234.ts.net:8741`)
})
