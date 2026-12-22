import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  askDocker,
  keepOutput,
  startDocker,
  type DockerClient,
} from '../../src/runtimes/score/sandbox/docker-client.ts'
import {
  emptyClientFolder,
  findDocker,
  startProcess,
} from '../../src/runtimes/score/sandbox/start-process.ts'
import { realClock } from './engine-helpers.ts'

// The real starter, with a small program that stands for `docker`.

let dir: string
let file: string
let client: DockerClient
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-docker-'))
  file = join(dir, 'docker')
  client = {
    start: startProcess,
    find: () => file,
    emptyFolder: emptyClientFolder(dir),
    dockerHost: undefined,
    clock: realClock,
  }
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})
const program = (body: string) => {
  writeFileSync(file, `#!${process.execPath}\n${body}`)
  chmodSync(file, 0o700)
}

test('only the fixed variables reach it, whatever the server was started with', async () => {
  vi.stubEnv('HTTPS_PROXY', 'http://user:made-up-password@proxy.example')
  vi.stubEnv('SCORE_HOME', '/work/score')
  vi.stubEnv('EXAMPLE_API_KEY', 'made-up-key')
  program('process.stdout.write(JSON.stringify([process.env, process.argv.slice(2)]))')
  const answer = await askDocker(client, ['version', '$(id) "x"'], 20_000)
  const [env, args] = JSON.parse(answer!.out) as [Record<string, string>, string[]]
  expect(env).toEqual({
    PATH: '/usr/bin:/bin',
    HOME: client.emptyFolder,
    DOCKER_CONFIG: client.emptyFolder,
  })
  expect(args).toEqual(['version', '$(id) "x"'])
})

test('256 KB of input arrive whole, and more output than is kept doesn’t block it', async () => {
  program(`const crypto = require('node:crypto'), hash = crypto.createHash('sha256')
process.stdin.on('data', (part) => hash.update(part)).on('end', () => {
  process.stderr.write(Buffer.alloc(3e6, 'e'))
  process.stdout.write(hash.digest('hex') + 'o'.repeat(3e6), () => (process.exitCode = 7))
})`)
  const input = Buffer.alloc(256 * 1024, 'input ')
  const child = startDocker(client, ['start'], input)!
  const output = keepOutput(child, 1000)
  expect(await child.ended).toBe(7)
  const { out, err, cut } = output()
  const { createHash } = await import('node:crypto')
  expect(out.toString().slice(0, 64)).toBe(createHash('sha256').update(input).digest('hex'))
  expect([out.length, err.length, cut]).toEqual([1000, 1000, true])
})

test('one that never ends is killed at its limit; one that can’t start answers nothing', async () => {
  program('setInterval(() => undefined, 1000)')
  expect(await askDocker(client, ['ps'], 200)).toBeNull()
  rmSync(file)
  expect(await askDocker(client, ['ps'], 20_000)).toBeNull()
  // An argument that is too long for the system.
  program('')
  expect(await askDocker(client, ['x'.repeat(200 * 1024)], 20_000)).toBeNull()
})

test('its folder is empty and private, also when something was in it', () => {
  writeFileSync(join(client.emptyFolder, 'config.json'), '{}')
  const outside = join(dir, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'kept'), '')
  expect(readdirSync(emptyClientFolder(dir))).toEqual([])
  expect(statSync(client.emptyFolder).mode & 0o777).toBe(0o700)
  rmSync(client.emptyFolder, { recursive: true })
  symlinkSync(outside, client.emptyFolder)
  expect(readdirSync(emptyClientFolder(dir))).toEqual([])
  expect(readdirSync(outside)).toEqual(['kept'])
})

test('docker is looked for in fixed places only', () => {
  vi.stubEnv('PATH', dir)
  mkdirSync(join(dir, 'folder'))
  writeFileSync(join(dir, 'plain'), '', { mode: 0o600 })
  program('')
  expect(findDocker([join(dir, 'none'), join(dir, 'folder'), join(dir, 'plain')])).toBeNull()
  expect(findDocker([join(dir, 'folder'), file])).toBe(file)
  expect([null, '/usr/bin/docker', '/usr/local/bin/docker', '/bin/docker']).toContain(findDocker())
})
