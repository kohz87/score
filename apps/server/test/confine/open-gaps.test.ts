import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  confinedCommand,
  confinementProblem,
  type Confinement,
} from '../../src/runtimes/confine/args.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'

// What the walls do NOT do (R2-11f, R2-11g, R3-14d), shown with the real bwrap. When one of these tests fails, a gap was closed:
// change its row in docs/invariants/v2-runtime.md.
let workspace: string
beforeEach(() => void (workspace = realpathSync(mkdtempSync(join(tmpdir(), 'score-gap-')))))
afterEach(() => rmSync(workspace, { recursive: true, force: true }))

function start(change: Partial<Confinement>) {
  const confinement: Confinement = {
    program: realpathSync('/bin/sh'),
    args: [],
    programFolders: [],
    workspace,
    workspaceWritable: true,
    network: false,
    resolvConf: null,
    home: '/tmp',
    env: {},
    ...change,
  }
  expect(confinementProblem(confinement, [])).toBeNull()
  const { file, args, env } = confinedCommand('/usr/bin/bwrap', confinement)
  const child = spawn(file, args, { cwd: '/', env, stdio: ['ignore', 'pipe', 'ignore'], detached: true }) // prettier-ignore
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk))
  const ended = new Promise<string>((resolve) => child.on('close', () => resolve(output)))
  return { child, ended }
}

describe.skipIf(!findBwrap().ok)('with the real bwrap (not run on a machine without it)', () => {
  test('a stopped program gets no time to end by itself (R2-11f)', async () => {
    const script = `trap 'echo tidy > tidy.txt; exit' TERM INT; echo ready; while :; do sleep 0.02; done`
    // Outside, the same script does end by itself.
    const plain = spawn('/bin/sh', ['-c', script], { cwd: workspace, stdio: ['ignore', 'pipe', 'ignore'] }) // prettier-ignore
    await new Promise((resolve) => plain.stdout.once('data', resolve))
    plain.kill('SIGTERM')
    await new Promise((resolve) => plain.on('close', resolve))
    expect(existsSync(join(workspace, 'tidy.txt'))).toBe(true)
    rmSync(join(workspace, 'tidy.txt'))

    const { child, ended } = start({ args: ['-c', script] })
    await new Promise((resolve) => child.stdout.once('data', resolve))
    process.kill(-child.pid!, 'SIGTERM')
    await ended
    expect(existsSync(join(workspace, 'tidy.txt'))).toBe(false)
  })

  test('a .git swapped for a link between the check and the start leaves an empty folder outside (R3-14d)', () => {
    const [work, outside] = [join(workspace, 'work'), join(workspace, 'outside')]
    for (const path of [work, outside]) mkdirSync(path)
    // Checked as a real folder; now it is a link that is only right while bwrap sets its walls up.
    symlinkSync(`/oldroot${outside}`, join(work, '.git'))
    const { file, args, env } = confinedCommand('/usr/bin/bwrap', {
      program: realpathSync('/bin/sh'),
      args: ['-c', 'echo x > .git/hooks/x'],
      programFolders: [],
      workspace: work,
      workspaceWritable: true,
      emptyInside: [join(work, '.git', 'hooks')],
      network: false,
      resolvConf: null,
      home: '/tmp',
      env: {},
    })
    spawnSync(file, args, { cwd: '/', env })
    expect(existsSync(join(outside, 'hooks'))).toBe(true)
    // Nothing the program writes gets there.
    expect(existsSync(join(outside, 'hooks', 'x'))).toBe(false)
  })

  test('a socket without a file is reached with the network on, and only then (R2-11g)', async () => {
    const name = `score-gap-${process.pid}`
    const server = createServer((socket) => socket.end('hello'))
    await new Promise<void>((resolve) => server.listen({ path: `\0${name}` }, resolve))
    const node = realpathSync(process.execPath)
    const script = `require('node:net').connect({ path: '\\0${name}' })
      .on('error', (error) => console.log(error.code)).on('data', (data) => console.log(String(data)))`
    const reach = (network: boolean) =>
      start({ program: node, programFolders: [dirname(node)], args: ['-e', script], network }).ended
    try {
      expect(await reach(true)).toBe('hello\n')
      expect(await reach(false)).toBe('ECONNREFUSED\n')
    } finally {
      server.close()
    }
  })
})
