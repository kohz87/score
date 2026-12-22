import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  dockerProbe,
  probeDocker,
  PROBE_REASONS,
  type DockerProbeDeps,
} from '../../src/runtimes/score/sandbox/docker-probe.ts'
import { IMAGE, MadeUpClock, MadeUpDocker, MadeUpRows, serverOn } from './docker-made-up.ts'

let clock: MadeUpClock
let docker: MadeUpDocker
let home: string
/** What a good container prints between the two words. */
let lines: string[]
let written: ((word: string) => string) | null
beforeEach(() => {
  clock = new MadeUpClock()
  docker = new MadeUpDocker(clock)
  home = mkdtempSync(join(tmpdir(), 'score-home-'))
  written = (word) => word
  lines = [
    'workspace yes',
    'tmp yes',
    'usr no',
    'root ro',
    'user 1000:1000',
    'bounding 0000000000000000',
    'privileges 1',
    'socket nono',
    'hidden no',
    'nets lo ',
  ]
  docker.answer = (args) => {
    if (args[0] === 'version') return { code: 0, out: 'linux\n' }
    if (args[0] === 'image') return { code: 0, out: `["example/tools@${IMAGE.digest}"]\n` }
    return undefined
  }
  docker.program = ({ args }) => {
    const [word, hidden] = args.slice(-2) as [string, string]
    const folder = /src=([^,]+)/.exec(args.find((arg) => arg.startsWith('type=bind'))!)![1]!
    if (written) writeFileSync(join(folder, 'out'), written(word))
    expect(readdirSync(home).map((name) => join(home, name))).toEqual([hidden])
    return { ms: 1, code: 0, output: [['out', Buffer.from([word, ...lines, word, ''].join('\n'))]] }
  }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const deps = (change: Partial<DockerProbeDeps> = {}): DockerProbeDeps => ({
  ...serverOn(docker, new MadeUpRows(docker)).deps,
  home,
  ...change,
})
const probe = (change: Partial<DockerProbeDeps> = {}) => clock.until(probeDocker(deps(change)))
const no = (reason: string) => ({ ready: false, reason })

test('it is ready when every wall stands, and leaves nothing behind', async () => {
  expect(await probe()).toEqual({ ready: true })
  expect(docker.containers.size).toBe(0)
  expect(readdirSync(home)).toEqual([])
  const create = docker.calls.find((call) => call.args[0] === 'create')!
  expect(create.args[create.args.indexOf('--network') + 1]).toBe('none')
  expect(docker.calls.some((call) => call.args.includes('pull'))).toBe(false)
})

test('each wall that is missing, and each line that is missing or doubled, is a failure', async () => {
  const good = [...lines]
  const broken = [
    'workspace no',
    'tmp no',
    'usr yes',
    'root rw',
    'user 0:0',
    'bounding 00000000a80425fb',
    'privileges 0',
    'socket yesno',
    'hidden yes',
    'nets lo eth0 ',
  ]
  expect(broken).toHaveLength(good.length)
  for (const at of good.keys())
    for (const change of [
      [broken[at]!],
      [],
      [good[at]!, good[at]!],
      [`${good[at]!.split(' ')[0]} `],
    ]) {
      lines = good.toSpliced(at, 1, ...change)
      expect(await probe(), lines.join('|')).toEqual(no(PROBE_REASONS.wall))
    }
  lines = good
  for (const wrong of [null, () => 'something else']) {
    written = wrong
    expect(await probe()).toEqual(no(PROBE_REASONS.wall))
  }
})

test('Docker that isn’t there, doesn’t answer or answers from elsewhere', async () => {
  expect(await probe({ find: () => null })).toEqual(no(PROBE_REASONS.notRunning))
  expect(await probe({ leftoversListed: () => false })).toEqual(no(PROBE_REASONS.notRunning))
  expect(await probe({ dockerHost: 'tcp://build.example' })).toEqual(no(PROBE_REASONS.remote))
  docker.mode = () => 'hang'
  expect(await probe()).toEqual(no(PROBE_REASONS.notRunning))
  docker.mode = (verb) => (['create', 'start', 'rm'].includes(verb) ? 'error' : 'ok')
  expect(await probe()).toEqual(no(PROBE_REASONS.wall))
  docker.mode = () => 'ok'
  docker.answer = () => ({ code: 0, out: 'windows\n' })
  expect(await probe()).toEqual(no(PROBE_REASONS.wall))
})

test('an image that is missing, another one under its name, or none chosen', async () => {
  expect(await probe({ image: () => null })).toEqual(no(PROBE_REASONS.noImage))
  const missing = { code: 1, out: '[]\n', err: 'Error: No such image: example/tools\n' }
  const images = (exact: object, named: object) => {
    docker.answer = (args) =>
      args[0] === 'version'
        ? { code: 0, out: 'linux' }
        : args[0] === 'image'
          ? { code: 0, ...(args.at(-1)!.includes('@') ? exact : named) }
          : undefined
  }
  images(missing, missing)
  expect(await probe()).toEqual(no(PROBE_REASONS.noImage))
  images(missing, { out: `["example/tools@sha256:${'0'.repeat(64)}"]` })
  expect(await probe()).toEqual(no(PROBE_REASONS.changed))
  images({ out: '[]' }, {})
  expect(await probe()).toEqual(no(PROBE_REASONS.changed))
  images({ code: 1, err: 'something else' }, {})
  expect(await probe()).toEqual(no(PROBE_REASONS.wall))
  expect(docker.started).toEqual([])
})

test('it asks Docker at most once a minute', async () => {
  const ask = dockerProbe(deps())
  await clock.until(Promise.all([ask(), ask()]))
  const calls = docker.calls.length
  await clock.pass(50_000)
  await clock.until(ask())
  expect(docker.calls).toHaveLength(calls)
  await clock.pass(10_000)
  await clock.until(ask())
  expect(docker.calls).toHaveLength(calls * 2)
})
