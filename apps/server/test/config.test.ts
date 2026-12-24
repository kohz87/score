import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { ZodError } from 'zod'
import { loadConfig, serverOrigin } from '../src/config.ts'

test('loads defaults without reading process.env', () => {
  expect(loadConfig({})).toEqual({
    home: join(homedir(), '.score'),
    host: '127.0.0.1',
    port: 8740,
    webOrigin: 'http://127.0.0.1:5173',
    mode: 'fake',
    updateRepo: 'kohz87/score',
    fakeSpeed: 1,
    fakeLoop: true,
    demoSamples: false,
    fakeHermes: false,
    serveWeb: false,
    terminal: false,
    ignoredInsecureHttp: false,
  })
})

test('loads explicit config and normalizes the web origin', () => {
  const env = {
    SCORE_HOME: '/tmp/score-test',
    SCORE_HERMES_HOME: '/tmp/hermes-test',
    SCORE_HOST: 'localhost',
    SCORE_PORT: '9000',
    SCORE_WEB_ORIGIN: 'https://localhost:5173/',
    SCORE_MODE: 'live',
    SCORE_UPDATE_REPO: 'acme/score-fork',
    SCORE_FAKE_SPEED: '2.5',
    SCORE_FAKE_LOOP: 'false',
  }
  expect(loadConfig(env)).toEqual({
    home: '/tmp/score-test',
    hermesHome: '/tmp/hermes-test',
    host: 'localhost',
    port: 9000,
    webOrigin: 'https://localhost:5173',
    mode: 'live',
    updateRepo: 'acme/score-fork',
    fakeSpeed: 2.5,
    fakeLoop: false,
    demoSamples: false,
    fakeHermes: false,
    serveWeb: false,
    terminal: false,
    ignoredInsecureHttp: false,
  })
  expect(env.SCORE_WEB_ORIGIN).toBe('https://localhost:5173/')
})

test.each([
  { SCORE_PORT: '0' },
  { SCORE_PORT: '65536' },
  { SCORE_PORT: '8740.5' },
  { SCORE_PORT: 'invalid' },
  { SCORE_MODE: 'unknown' },
  { SCORE_FAKE_LOOP: 'yes' },
  { SCORE_FAKE_LOOP: '' },
  { SCORE_FAKE_SPEED: '0' },
  { SCORE_FAKE_SPEED: '-1' },
  { SCORE_FAKE_SPEED: 'NaN' },
  { SCORE_FAKE_SPEED: 'Infinity' },
  { SCORE_FAKE_SPEED: '' },
  { SCORE_HOME: '' },
  { SCORE_HERMES_HOME: '' },
  { SCORE_HOST: 'localhost/path' },
  { SCORE_WEB_ORIGIN: 'file:///tmp/score' },
  { SCORE_WEB_ORIGIN: 'http://localhost:5173/pair' },
  { SCORE_WEB_ORIGIN: 'http://user:password@localhost:5173' },
  { SCORE_WEB_ORIGIN: 'http://localhost:5173?token=secret' },
  { SCORE_WEB_ORIGIN: 'not-a-url' },
])('rejects invalid config %j', (env) => {
  expect(() => loadConfig(env)).toThrow(ZodError)
})

test('constructs IPv6 and default server origins', () => {
  expect(serverOrigin(loadConfig({}))).toBe('http://127.0.0.1:8740')
  expect(serverOrigin(loadConfig({ SCORE_HOST: '::1' }))).toBe('http://[::1]:8740')
})

test('gateway URL is optional and must be a credential-free HTTP origin', () => {
  expect(loadConfig({ SCORE_HERMES_URL: 'http://localhost:8643' }).hermesUrl).toBe(
    'http://localhost:8643',
  )
  for (const value of [
    '',
    'file:///tmp/fixture',
    'http://user:pass@localhost',
    'http://localhost/path',
    'http://localhost?key=example',
  ]) {
    expect(() => loadConfig({ SCORE_HERMES_URL: value })).toThrow(ZodError)
  }
})
test('bridge install source has no URL credentials and its revision is a full commit pin', () => {
  const url = 'https://example.invalid/score.git#hermes-plugin/score_bridge'
  expect(
    loadConfig({ SCORE_BRIDGE_INSTALL_URL: url, SCORE_BRIDGE_INSTALL_REF: 'a'.repeat(40) }),
  ).toMatchObject({ bridgeInstallUrl: url, bridgeInstallRef: 'a'.repeat(40) })
  for (const value of [
    'https://user:password@example.invalid/repo.git',
    'https://example.invalid/repo.git?key=secret',
    'ssh://example.invalid/repo',
  ])
    expect(() => loadConfig({ SCORE_BRIDGE_INSTALL_URL: value })).toThrow(ZodError)
  expect(() => loadConfig({ SCORE_BRIDGE_INSTALL_REF: 'main' })).toThrow(ZodError)
})

test('the dev web origin follows SCORE_WEB_PORT unless SCORE_WEB_ORIGIN is set', () => {
  expect(loadConfig({ SCORE_WEB_PORT: '5595' }).webOrigin).toBe('http://127.0.0.1:5595')
  expect(
    loadConfig({ SCORE_WEB_PORT: '5595', SCORE_WEB_ORIGIN: 'http://127.0.0.1:6000' }).webOrigin,
  ).toBe('http://127.0.0.1:6000')
})

test('a folder of named certificates needs a default certificate (5.22)', () => {
  const remote = {
    SCORE_REMOTE: '1',
    SCORE_HOST: '192.168.1.20',
    SCORE_PUBLIC_ORIGINS: 'https://192.168.1.20:8741',
    SCORE_TLS_NAMES_DIR: '/tmp/names',
  }
  expect(() => loadConfig(remote)).toThrow(/SCORE_TLS_NAMES_DIR needs a default certificate/)
  expect(
    loadConfig({ ...remote, SCORE_TLS_CERT: '/tmp/a.crt', SCORE_TLS_KEY: '/tmp/a.key' }).remote
      ?.tlsNamesDir,
  ).toBe('/tmp/names')
})

test('the web terminal is on only with SCORE_TERMINAL=1', () => {
  expect(loadConfig({}).terminal).toBe(false)
  expect(loadConfig({ SCORE_TERMINAL: '0' }).terminal).toBe(false)
  expect(loadConfig({ SCORE_TERMINAL: '1' }).terminal).toBe(true)
  expect(() => loadConfig({ SCORE_TERMINAL: 'yes' })).toThrow()
})
