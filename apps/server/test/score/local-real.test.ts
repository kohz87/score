import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs' // prettier-ignore
import { createServer } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import { probeConfinement } from '../../src/runtimes/confine/probe.ts'
import { cleanUpLocal } from '../../src/runtimes/score/sandbox/local-cleanup.ts'
import { realProcesses } from '../../src/runtimes/score/sandbox/local-ending.ts'
import { createLocalSandbox, type LocalDeps } from '../../src/runtimes/score/sandbox/local-run.ts'
import type { LocalSandboxRow } from '../../src/runtimes/score/sandbox/local-store.ts'
import { createLocalUnits } from '../../src/runtimes/score/sandbox/local-unit.ts'
import { startHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import type { SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { realClock } from './engine-helpers.ts'
import { filesIn, folder } from './files-helpers.ts'
import { failed, localShell } from './local-made-up.ts'

// The real bwrap (RT.R3-14): temporary folders, a made-up home with a made-up secret, no network.

const found = findBwrap()
if (!found.ok) console.info(`local-real.test.ts: not run (${found.reason})`)

describe.runIf(found.ok)('the real bwrap', () => {
  const CANARY = 'made-up-canary-of-the-sealing-key'
  const units = createLocalUnits(
    realRunTool,
    randomBytes(8).toString('hex'),
    process.env.XDG_RUNTIME_DIR,
  )
  const rows = new Map<string, LocalSandboxRow & { bootId: string }>()
  let home: string
  let work: string
  let state: ReturnType<LocalDeps['confinement']>
  beforeAll(async () => {
    home = folder('score-local-home-')
    work = folder('score-local-work-')
    writeFileSync(join(home, 'sealing.key'), CANARY, { mode: 0o600 })
    mkdirSync(join(work, '.git', 'hooks'), { recursive: true })
    const probe = await probeConfinement({ home, forbidden: [home], network: false })
    state = { networkOff: probe, networkOn: failed }
    await units.test()
    console.info(`limits: ${units.ready() ? 'a unit' : 'prlimit only (the unit part is not run)'}`)
  }, 60_000)
  afterAll(() => {
    for (const path of [home, work]) rmSync(path, { recursive: true, force: true })
  })

  const deps = (change: Partial<LocalDeps> = {}): LocalDeps => ({
    start: startHeld,
    confinement: () => state,
    bwrap: findBwrap,
    python: () => pdeathsigSupport().python,
    forbidden: [home],
    programs: localPrograms(),
    checkRoot: (path) => Promise.resolve(path),
    runIsOpen: () => true,
    leftoversListed: () => true,
    store: {
      made: (row) => void rows.set(row.id, { ...row, bootId: realProcesses.bootId()! }),
      gone: (id) => void rows.delete(id),
    },
    processes: realProcesses,
    units,
    clock: realClock,
    ...change,
  })
  const withoutUnits = { units: { ready: () => false, wrap: units.wrap } }
  const said = async (
    command: string,
    change: Partial<LocalDeps> = {},
    request: Partial<SandboxRequest> = {},
  ) => {
    const end = await createLocalSandbox(deps(change)).run(localShell(work, command, request))
    if (end.kind !== 'exited') throw new Error(`It ended as ${end.kind}`)
    return { code: end.code, out: end.out.toString(), err: end.err.toString() }
  }

  test('the probe passes; code and output come back; no row is left', async () => {
    expect(state.networkOff).toMatchObject({ passed: true })
    expect(await said('echo out; echo err >&2; exit 7')).toEqual({
      code: 7,
      out: 'out\n',
      err: 'err\n',
    })
    expect(await said('exit 1')).toMatchObject({ code: 1 })
    expect(await said('kill -9 $$', withoutUnits)).toMatchObject({ code: 137 })
    expect(rows.size).toBe(0)
  })

  test('it sees the workspace, three variables and nothing else that is open', async () => {
    const { out } = await said(
      `env | cut -d= -f1 | sort | tr '\\n' ' '; echo; ls /proc/self/fd | tr '\\n' ' '; ls -d /run /home/* 2>/dev/null; tr -d '\\0' < /proc/1/environ | wc -c`,
    )
    // 3 is the folder that ls itself reads.
    expect(out).toBe('HOME LANG PATH PWD \n0 1 2 3 0\n')
  })

  test('the workspace can be written; the hooks can’t, and nothing of them is shown', async () => {
    writeFileSync(join(work, '.git', 'hooks', 'own'), 'x')
    const { out } = await said(
      'echo hi > made; ls .git/hooks; echo x > .git/hooks/pre-commit || echo refused',
    )
    expect(out).toBe('refused\n')
    expect(readFileSync(join(work, 'made'), 'utf8')).toBe('hi\n')
    expect(statSync(join(work, 'made')).uid).toBe(process.getuid!())
    expect(readdirSync(join(work, '.git', 'hooks'))).toEqual(['own'])
  })

  test('the sealing key can’t be read, by a command or a file tool, links included (13 #17)', async () => {
    const key = join(home, 'sealing.key')
    symlinkSync(key, join(work, 'notes.txt'))
    symlinkSync(home, join(work, 'docs'))
    const up = '../'.repeat(12)
    const ways = [key, `${up}${key}`, 'notes.txt', 'docs/sealing.key', `/proc/1/root${key}`, `/proc/1/cwd/docs/sealing.key`] // prettier-ignore
    for (const change of [{}, withoutUnits])
      for (const way of ways) {
        const { out, err, code } = await said(`cat '${way}'; ln '${way}' hard; cp '${way}' copy; cat hard copy`, change) // prettier-ignore
        expect(code).not.toBe(0)
        expect(out + err).not.toContain(CANARY)
      }
    const files = filesIn(work, {
      run: (request) =>
        createLocalSandbox(deps()).run({
          ...request,
          place: { sandbox: 'local', network: false, folder: work },
        }),
    })
    for (const way of ways) {
      expect((await files.read(way)).text).not.toContain(CANARY)
      expect((await files.edit(way, 'made-up', 'x')).state).toBe('error')
    }
    expect((await files.search('made-up-canary')).text).not.toContain('sealing.key')
    expect(readFileSync(key, 'utf8')).toBe(CANARY)
    // And the same tools do work here, so what they didn't find wasn't there.
    expect(await files.write('sub/a.txt', 'one two\n')).toMatchObject({ state: 'ok' })
    expect((await files.search('one two')).text).toContain('sub/a.txt:1: one two')
  }, 60_000)

  test('a port of this computer can’t be reached', async () => {
    let reached = false
    const server = createServer((socket) => ((reached = true), socket.destroy()))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    const { out } = await said(`bash -c 'exec 3<>/dev/tcp/127.0.0.1/${port}' || echo closed`)
    server.close()
    expect([out, reached]).toEqual(['closed\n', false])
  })

  test('a folder swapped for a link after the check isn’t shown (R2-11e)', async () => {
    const other = folder('score-local-swap-')
    const moved = `${other}-moved`
    writeFileSync(join(other, 'mine'), '')
    const start: LocalDeps['start'] = (...call) => {
      // Between the last look and the start of bwrap.
      spawnSync('/usr/bin/mv', [other, moved])
      symlinkSync(home, other)
      return startHeld(...call)
    }
    const sandbox = createLocalSandbox(deps({ start }))
    const end = await sandbox.run(localShell(other, 'ls; cat sealing.key'))
    rmSync(other, { force: true })
    rmSync(moved, { recursive: true, force: true })
    expect(JSON.stringify(end)).not.toContain(CANARY)
    if (end.kind === 'exited') expect(end.out.toString()).toBe('mine\n')
    else expect(end.kind).toBe('unavailable')
  })

  test('a background program ends with the command, at the time limit and at Stop', async () => {
    const tick = '(while :; do echo x >> ticks; sleep 0.02; done) & '
    const quiet = async () => {
      const size = () => readFileSync(join(work, 'ticks')).length
      const before = size()
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(size()).toBe(before)
      expect(rows.size).toBe(0)
      rmSync(join(work, 'ticks'))
    }
    await said(`${tick}sleep 0.2`)
    await quiet()
    const sandbox = createLocalSandbox(deps())
    const late = await sandbox.run(localShell(work, `${tick}wait`, { timeoutMs: 800 }))
    expect(late.kind).toBe('timeout')
    await quiet()
    const running = sandbox.run(localShell(work, `${tick}wait`))
    await expect.poll(() => readdirSync(work)).toContain('ticks')
    expect(await sandbox.stop('run')).toBe('stopped')
    expect((await running).kind).toBe('stopped')
    await quiet()
  })

  test('a command that forks many times stops at the limit, with a unit and without', async () => {
    const many = 'i=0; while [ $i -lt 700 ]; do sleep 2 & i=$((i+1)); done; echo all'
    for (const change of units.ready() ? [{}, withoutUnits] : [withoutUnits]) {
      const { out, err } = await said(many, change)
      expect(out).not.toContain('all')
      expect(err).toMatch(/fork/i)
    }
  }, 60_000)

  test('a program that takes more memory than the limit is killed', async ({ skip }) => {
    if (!units.ready()) return skip('not run: no units here')
    const end = await createLocalSandbox(deps()).run(localShell(work, 'head -c 2300000000 /dev/zero > /tmp/big && echo written')) // prettier-ignore
    expect('out' in end && end.out.toString()).not.toContain('written')
    expect(rows.size).toBe(0)
  }, 60_000)

  test('what a dead server left is ended by the next one, and a process that isn’t the recorded one isn’t', async () => {
    const child = startHeld('/usr/bin/sleep', ['60'], { env: {}, open: [] })
    const other = startHeld('/usr/bin/sleep', ['60'], { env: {}, open: [] })
    const row = { runId: 'run', agentId: 'builder', bootId: realProcesses.bootId()! }
    rows.set('a', { ...row, id: 'a', process: child.identity! })
    rows.set('b', { ...row, id: 'b', process: { ...other.identity!, startTime: '1' } })
    const { blocked } = await cleanUpLocal({
      store: { open: () => [...rows.values()], gone: (id) => void rows.delete(id) },
      processes: realProcesses,
      units: units.ready() ? units : null,
      clock: realClock,
      signal: new AbortController().signal,
    })
    expect([blocked.size, rows.size]).toEqual([0, 0])
    expect(await child.ended).toBeNull()
    expect(realProcesses.lives(other.identity!)).toBe(true)
    other.kill()
    await other.ended
  })

  test('what agents use every day still works with the keyring shut (LD-23)', async () => {
    // Node isn't among the programs of every computer: the one that runs this lies in the workspace here.
    copyFileSync(process.execPath, join(work, 'node'))
    writeFileSync(
      join(work, 'all.mjs'),
      `import { createServer } from 'node:http'
import { createHash, webcrypto } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
await Promise.all(Array.from({ length: 50 }, (_, n) => writeFile('f' + n, String(n))))
const read = await Promise.all(Array.from({ length: 50 }, (_, n) => readFile('f' + n, 'utf8')))
const server = createServer((_, answer) => answer.end('served')).listen(0, '127.0.0.1')
await new Promise((resolve) => server.on('listening', resolve))
const page = await (await fetch('http://127.0.0.1:' + server.address().port)).text()
server.close()
const said = await new Promise((resolve) =>
  new Worker('require("worker_threads").parentPort.postMessage("worked")', { eval: true }).on('message', resolve))
await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
console.log(read.length, page, said, createHash('sha256').update('x').digest('hex').length, execFileSync('/usr/bin/echo', ['ran']) + '')`,
    )
    writeFileSync(
      join(work, 'all.py'),
      `import asyncio, hashlib, multiprocessing, secrets, sqlite3, ssl, subprocess, tempfile
def twice(n): return 2 * n
async def served():
    async def answer(reader, writer):
        writer.write(b'served'); await writer.drain(); writer.close()
    server = await asyncio.start_server(answer, '127.0.0.1', 0)
    reader, writer = await asyncio.open_connection(*server.sockets[0].getsockname())
    said = await reader.read(); writer.close(); server.close()
    return said.decode()
if __name__ == '__main__':
    ssl.create_default_context(); secrets.token_bytes(8)
    with multiprocessing.Pool(2) as pool: numbers = pool.map(twice, [1, 2])
    with tempfile.NamedTemporaryFile() as kept: sqlite3.connect(kept.name).execute('create table t (a)')
    print(numbers, asyncio.run(served()), len(hashlib.sha256(b'x').hexdigest()), subprocess.check_output(['/usr/bin/echo', 'ran']).decode())`,
    )
    const git =
      'mkdir -p repo && cd repo && git init -q . && echo a > a && git add a && git -c user.name=x -c user.email=x@example.com commit -qm one && git clone -q . ../copy && git -C ../copy log --format=%s && git status --short && git gc -q && git fsck'
    for (const change of units.ready() ? [{}, withoutUnits] : [withoutUnits]) {
      expect(await said('./node all.mjs', change)).toEqual({ code: 0, out: '50 served worked 64 ran\n\n', err: '' }) // prettier-ignore
      expect(await said('python3 all.py', change)).toEqual({ code: 0, out: '[2, 4] served 64 ran\n\n', err: '' }) // prettier-ignore
      expect(await said(git, change)).toMatchObject({ code: 0, out: 'one\n' })
      expect(await said('rm -rf repo copy; echo x | gzip | gunzip; echo b | sha256sum | wc -c', change)).toMatchObject({ code: 0, out: 'x\n68\n' }) // prettier-ignore
    }
  }, 120_000)

  test('the time per command', async () => {
    for (const [name, change] of [
      ['unit', {}],
      ['prlimit', withoutUnits],
    ] as const) {
      const times: number[] = []
      for (let n = 0; n < 10; n += 1) {
        const start = performance.now()
        await said('true', change)
        times.push(performance.now() - start)
      }
      times.sort((a, b) => a - b)
      console.info(`one command (${name}): middle ${Math.round(times[5]!)} ms, longest ${Math.round(times[9]!)} ms`) // prettier-ignore
    }
  })
})
