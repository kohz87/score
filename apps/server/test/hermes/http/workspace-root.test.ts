import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-ws-http-')))
afterAll(() => fs.rmSync(base, { recursive: true, force: true }))

let app: ReturnType<typeof buildApp>
let port: FakePort
let cookie = ''
let root = ''
let outside = ''
let n = 0
const W = '/api/agents/builder/workspace'

beforeEach(async () => {
  const dir = path.join(base, String(++n))
  root = path.join(dir, 'project')
  outside = path.join(dir, 'outside')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(root, 'README.md'), '# hi\n')
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1\n')
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside secret')
  port = new FakePort(1, {}, false)
  await port.setWorkspaceCwd('builder', root)
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: path.join(dir, 'score-home') }),
    logger: false,
    port,
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
})
afterEach(async () => {
  await app.close()
  port.workspaceDispose()
})

const human = () => ({ 'x-score-client': 'web', cookie })
const call = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  headers: Record<string, string> = human(),
) => app.inject({ method, url, headers, ...(payload ? { payload } : {}) })

describe('state and root', () => {
  test('reports the root, a remote backend and an unset folder with the reason', async () => {
    expect((await call('GET', W)).json()).toEqual({ root, available: true, reason: null })
    const remote = (await call('GET', '/api/agents/designer/workspace')).json()
    expect(remote).toMatchObject({ root: null, available: false })
    expect(remote.reason).toMatch(/remote terminal \(docker\)/)
    expect((await call('GET', '/api/agents/designer/workspace/tree')).statusCode).toBe(409)
    expect((await call('GET', '/api/agents/nobody/workspace')).statusCode).toBe(404)
  })
  test('a configured root that fails the checks makes the workspace unavailable', async () => {
    await port.setWorkspaceCwd('builder', os.homedir())
    const state = (await call('GET', W)).json()
    expect(state.available).toBe(false)
    expect(state.reason).toMatch(/home folder/)
    await port.setWorkspaceCwd('builder', '.')
    expect((await call('GET', W)).json().reason).toMatch(/No workspace folder/)
  })
  test('set folder: refuses dangerous or missing folders, accepts an existing one', async () => {
    for (const bad of [
      '/',
      os.homedir(),
      path.join(os.homedir(), '.hermes'),
      path.join(os.homedir(), '.ssh'),
      path.join(root, 'missing'),
      path.join(root, 'README.md'),
      'relative',
    ]) {
      const response = await call('PUT', `${W}/root`, { path: bad })
      expect(response.statusCode, bad).toBe(409)
      expect(response.json().error.code).toBe('workspace_unavailable')
    }
    expect((await call('GET', W)).json().root).toBe(root)
    const ok = await call('PUT', `${W}/root`, { path: path.join(root, 'src') })
    expect(ok.json()).toEqual({ root: path.join(root, 'src'), available: true, reason: null })
    expect((await call('GET', W)).json().root).toBe(path.join(root, 'src'))
    expect(
      (await call('PUT', '/api/agents/designer/workspace/root', { path: root })).statusCode,
    ).toBe(409)
  })
})

describe('default Hermes home stays protected with a custom one', () => {
  test('~/.hermes cannot become the workspace when SCORE_HERMES_HOME points elsewhere', async () => {
    const fakeHome = path.join(path.dirname(root), 'fakehome')
    fs.mkdirSync(path.join(fakeHome, '.hermes'), { recursive: true })
    const savedHome = process.env.HOME
    process.env.HOME = fakeHome
    const custom = buildApp({
      config: loadConfig({
        SCORE_MODE: 'fake',
        SCORE_HOME: path.join(fakeHome, 'sh'),
        SCORE_HERMES_HOME: path.join(fakeHome, 'elsewhere'),
      }),
      logger: false,
      port,
    })
    try {
      const paired = await custom.inject({
        method: 'POST',
        url: '/api/session/pair',
        headers: { 'x-score-client': 'web' },
        payload: { token: custom.pairing.createToken() },
      })
      const headers = {
        'x-score-client': 'web',
        cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
      }
      const res = await custom.inject({
        method: 'PUT',
        url: `${W}/root`,
        headers,
        payload: { path: path.join(fakeHome, '.hermes') },
      })
      expect(res.statusCode).toBe(409)
    } finally {
      process.env.HOME = savedHome
      await custom.close()
    }
  })
})
