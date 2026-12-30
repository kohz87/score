import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs' // prettier-ignore
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import { loadConfig } from '../../src/config.ts'
import { startProgram, type BoxPlan } from '../../src/connector-programs/box-start.ts'
import { fetchPlan } from '../../src/connector-programs/maker.ts'
import { preparePlace, programPlace } from '../../src/connector-programs/place.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import type { ConnectorPrograms } from '../../src/connector-programs/programs.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { mcpToolsOf } from '../../src/domain/mcp-servers/tools.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { buildConnectorPrograms } from '../../src/start-server-connector-programs.ts'
import { realProcesses } from '../../src/runtimes/score/sandbox/local-ending.ts'
import { startHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import { migrationDir } from '../db-helpers.ts'
import { realClock } from '../score/engine-helpers.ts'

// A connector that is a program, in the real box (RT.R3-11): temporary folders, a made-up secret, no package and no internet.

const found = findBwrap()
if (!found.ok) console.info(`program-real.test.ts: not run (${found.reason})`)
const EXAMPLE = fileURLToPath(new URL('./example-server.mjs', import.meta.url))
const VALUE = 'made-up value of a program'
const CANARY = 'made-up canary of the sealing key'
const never = new AbortController().signal

/** A made-up MCP server of the plain kind: one JSON message a line. */
const PYTHON_SERVER = `import asyncio, json, os, subprocess, sys, threading
async def loop():
    async def answer(reader, writer):
        writer.write(b'served'); await writer.drain(); writer.close()
    server = await asyncio.start_server(answer, '127.0.0.1', 0)
    reader, writer = await asyncio.open_connection(*server.sockets[0].getsockname())
    said = await reader.read(); writer.close(); server.close()
    return said.decode()
def work():
    found = []
    one = threading.Thread(target=lambda: found.append(42)); one.start(); one.join()
    ran = subprocess.check_output(['/usr/bin/echo', 'ran']).decode().strip()
    return {'thread': found[0], 'loop': asyncio.run(loop()), 'ran': ran, 'value': os.environ['EXAMPLE_TOKEN']}
for line in sys.stdin:
    asked = json.loads(line)
    result = {
        'initialize': lambda: {'protocolVersion': asked['params']['protocolVersion'], 'capabilities': {}},
        'tools/list': lambda: {'tools': [{'name': 'work', 'description': 'Works', 'inputSchema': {'type': 'object'}}]},
        'tools/call': lambda: {'content': [{'type': 'text', 'text': json.dumps(work())}]},
    }.get(asked.get('method'))
    if result: print(json.dumps({'jsonrpc': '2.0', 'id': asked['id'], 'result': result()}), flush=True)
`
/** The numbers of all processes that were started with these words. */
const processesWith = (words: string): string[] =>
  readdirSync('/proc').filter((pid) => {
    if (!/^\d+$/.test(pid)) return false
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').includes(words)
    } catch {
      return false
    }
  })

describe.runIf(found.ok)('the real box', () => {
  let db: ScoreDb
  const seal = sealer(randomBytes(32))
  const errors: unknown[] = []
  let top: string
  let source: string
  let readable: string
  let writable: string
  let programs: ConnectorPrograms

  const digest = (id: string) => programs.view(db.sqlite, id)!.digest
  const call = async (id: string, name: string, args: Record<string, unknown> = {}) => {
    const answer = await programs.call(id, { name, args }, () => true, never)
    if (answer.kind !== 'result') return answer
    const { content } = answer.result as { content: { text: string }[] }
    return JSON.parse(content[0]!.text) as unknown
  }
  const add = (id: string, over: Partial<Parameters<typeof programs.create>[0]> = {}) =>
    programs.create({
      ...{ id, label: id, command: 'node', args: ['example-server.mjs', '$HOME; echo'], source },
      ...{ env: [{ name: 'EXAMPLE_TOKEN', value: VALUE }], network: 'none', folders: [] },
      ...over,
    })
  const until = async (what: () => boolean) => {
    for (let n = 0; n < 200 && !what(); n += 1) await realClock.sleep(50, never)
    expect(what()).toBe(true)
  }

  beforeAll(async () => {
    top = realpathSync(mkdtempSync(join(tmpdir(), 'score-programs-')))
    source = join(top, 'source')
    readable = join(top, 'readable')
    writable = join(top, 'writable')
    for (const folder of [source, readable, writable, join(top, 'home'), join(top, 'work')])
      mkdirSync(folder)
    // One for all of these tests: the usual helper makes one for each.
    db = openDatabase(join(top, 'score.db'))
    migrate(db, migrationDir)
    writeFileSync(join(top, 'home', 'sealing.key'), CANARY)
    writeFileSync(join(readable, 'note.txt'), 'a note')
    copyFileSync(EXAMPLE, join(source, 'example-server.mjs'))
    writeFileSync(join(source, 'made-up.pem'), CANARY)
    programs = buildConnectorPrograms({
      config: loadConfig({
        ...{ SCORE_MODE: 'live', SCORE_HOME: join(top, 'home') },
        ...{ SCORE_WORKSPACES: join(top, 'work'), HERMES_HOME: join(top, 'hermes') },
      }),
      ...{ db, clock: realClock, sealer: () => seal, madeUp: false },
      installationId: randomBytes(8).toString('hex'),
      onError: (error) => void errors.push(error),
      onChange: () => undefined,
    })
    await programs.cleanUp()
  }, 60_000)
  afterAll(async () => {
    await programs.close()
    db.close()
    rmSync(top, { recursive: true, force: true })
    expect(errors).toEqual([])
  })
  /** The limits of this computer are looked at in the background. */
  const list = async (id: string) => {
    for (let n = 0; ; n += 1)
      try {
        return await programs.list(id)
      } catch (error) {
        if (n > 100 || !(error as Error).message.includes('still looking')) throw error
        await realClock.sleep(100, never)
      }
  }

  test('a folder with a link that leads out is no program, and nothing of it stays', async () => {
    const link = join(source, 'link')
    symlinkSync(join(top, 'home', 'sealing.key'), link)
    await expect(add('linked')).rejects.toThrow('leads out')
    rmSync(link)
    const place = join(top, 'work', 'desks', '.connectors', 'linked')
    expect(readdirSync(place).filter((name) => name.startsWith('code-'))).toEqual([])
  })

  test('nothing runs before the yes; then it runs with its words, its values and nothing else', async () => {
    await add('first')
    await expect(list('first')).rejects.toThrow('approve')
    expect(processesWith('example-server.mjs $HOME; echo')).toEqual([])
    programs.approve('first', digest('first'))
    const before = performance.now()
    await list('first')
    console.info(`a start with its list of tools: ${Math.round(performance.now() - before)} ms`)
    expect(mcpToolsOf(db.sqlite, 'first').map(({ name }) => name)).toContain('look')
    const seen = (await call('first', 'look')) as Record<string, unknown> & {
      env: Record<string, string>
    }
    expect(seen['args']).toEqual(['$HOME; echo'])
    expect(seen.env['EXAMPLE_TOKEN']).toBe(VALUE)
    expect(Object.keys(seen.env).sort()).toEqual([
      ...['EXAMPLE_TOKEN', 'HOME', 'LANG', 'NODE_OPTIONS', 'PATH'],
      ...['PYTHONDONTWRITEBYTECODE', 'PYTHONNOUSERSITE', 'TMPDIR'],
    ])
    expect(seen['home']).toEqual([])
    expect(seen['run']).toEqual([])
    expect(seen['processes']).toBeLessThan(5)
    // The value is in no command line of this computer.
    expect(processesWith(VALUE)).toEqual([])
    expect(programs.view(db.sqlite, 'first')).toMatchObject({
      ...{ running: true, state: 'ready', said: 'ready with [redacted]' },
    })
  }, 60_000)

  test('no way to files, secrets, Score or a network', async () => {
    const score = createServer((_, response) => response.end(CANARY))
    await new Promise<void>((resolve) => score.listen(0, '127.0.0.1', resolve))
    const { port } = score.address() as AddressInfo
    const key = join(top, 'home', 'sealing.key')
    const { cwd } = (await call('first', 'look')) as { cwd: string }
    const read: string[] = []
    for (const path of [
      ...[key, 'made-up.pem', EXAMPLE, join(source, 'example-server.mjs')],
      ...[`/proc/1/root${key}`, join(readable, 'note.txt'), join(top, 'work'), '/etc/shadow'],
    ]) {
      const said = await call('first', 'read', { path })
      if (typeof said !== 'string' || !/^E[A-Z]+$/.test(said)) read.push(path)
    }
    expect(read).toEqual([])
    for (const path of ['example-server.mjs', 'new', join(cwd, 'new'), '/usr/new', key])
      expect([path, await call('first', 'write', { path })]).not.toEqual([path, 'done'])
    for (const to of [
      { host: '127.0.0.1', port },
      { host: '127.0.0.1', port: 3128 },
      { host: '192.0.2.1', port: 443 },
      { path: `${process.env.XDG_RUNTIME_DIR}/bus` },
      { path: '/run/docker.sock' },
    ])
      expect([to, await call('first', 'reach', { to })]).not.toEqual([to, 'reached'])
    await new Promise((resolve) => score.close(resolve))
  }, 60_000)

  test('its own folder stays between two starts; an added folder is there, read-only or not', async () => {
    const folders = [
      { path: readable, write: false },
      { path: writable, write: true },
    ]
    await add('second', { folders })
    programs.approve('second', digest('second'))
    await list('second')
    const { env } = (await call('second', 'look')) as { env: { HOME: string } }
    const kept = join(env.HOME, 'kept')
    expect(await call('second', 'write', { path: kept })).toBe('done')
    expect(await call('second', 'read', { path: join(readable, 'note.txt') })).toBe('a note')
    expect(await call('second', 'write', { path: join(readable, 'note.txt') })).toBe('EROFS')
    expect(await call('second', 'write', { path: join(writable, 'made') })).toBe('done')
    expect(readFileSync(join(writable, 'made'), 'utf8')).toBe('written')
    // It ends by itself; the next tool starts it again.
    expect(await call('second', 'end')).toMatchObject({ kind: 'failed', maybeDone: true })
    expect(await call('second', 'read', { path: kept })).toBe('written')
  }, 60_000)

  test('nothing it started survives its end', async () => {
    expect(await call('first', 'leave')).toBe('left')
    expect(processesWith('sleep 7654321')).not.toEqual([])
    await programs.change('first', {
      ...{ command: 'node', args: ['example-server.mjs', 'other'], source, network: 'none' },
      ...{ env: [{ name: 'EXAMPLE_TOKEN' }], folders: [] },
    })
    await until(() => processesWith('sleep 7654321').length === 0)
    expect(programs.view(db.sqlite, 'first')).toMatchObject({ state: 'approve', running: false })
    await expect(call('first', 'look')).rejects.toThrow('approve')
    const rows = db.sqlite.prepare('SELECT 1 FROM connector_program_runs WHERE server_id = ?')
    expect(rows.all('first')).toEqual([])
  }, 60_000)

  test('an agent that changes the folder changes nothing; a changed copy doesn’t start', async () => {
    programs.approve('first', digest('first'))
    writeFileSync(join(source, 'example-server.mjs'), 'process.exit(0)')
    expect(await call('first', 'say', { text: 'as approved' })).toBe('as approved')
    const place = join(top, 'work', 'desks', '.connectors', 'first')
    const copies = readdirSync(place).filter((name) => name.startsWith('code-'))
    expect(copies).toHaveLength(1)
    const copy = join(place, copies[0]!)
    expect(readdirSync(copy).sort()).toEqual(['example-server.mjs'])
    await call('first', 'end')
    chmodSync(join(copy, 'example-server.mjs'), 0o600)
    writeFileSync(join(copy, 'example-server.mjs'), 'process.exit(0)')
    await expect(call('first', 'look')).rejects.toThrow('isn’t what you approved')

    await add('third')
    programs.approve('third', digest('third'))
    await expect(list('third')).rejects.toThrow('ended before it answered')
  }, 60_000)

  test('npm and Python start in the box with what they are shown', async () => {
    const { node } = localPrograms()
    const base = join(top, 'work', 'desks')
    const place = programPlace(base, 'fetches')
    preparePlace(base, place)
    // As Score starts them, with the filter for the keyring (LD-23).
    const run = async (plan: Pick<BoxPlan, 'starts' | 'args' | 'shown' | 'env'>) => {
      const whole = { id: 'fetches', place, own: place.own, code: null, internet: false }
      const box = startProgram(
        { ...whole, folders: [], values: {}, ...plan },
        {
          ...{
            start: startHeld,
            bwrap: () => findBwrap(),
            python: () => pdeathsigSupport().python,
          },
          ...{ forbidden: [], node, runs: { made: () => undefined }, processes: realProcesses },
          units: { ready: () => true, wrap: (_id, command) => command, nameOf: () => 'made-up' },
        },
      )
      const said = { out: '', err: '' }
      box.onOutput((stream, piece) => (said[stream] += piece.toString()))
      box.say(null)
      await box.ended
      return said.out || said.err
    }
    const into = join(place.own, 'code')
    const npm = fetchPlan({ from: 'npm', name: 'x', version: '1.2.3' }, { node, own: place.own, into }) // prettier-ignore
    expect(await run({ ...npm, args: ['--version'] })).toMatch(/^\d+\.\d+\.\d+\n$/)
    const python = { starts: { with: 'python', file: null }, args: ['-c', 'print(6 * 7)'] } as const
    expect(await run(python)).toBe('42\n')
    // NEW R3-11i: what an earlier version left in HOME is loaded by neither, whatever starts them.
    const plant = (path: string, text: string) => {
      mkdirSync(dirname(join(place.own, path)), { recursive: true })
      writeFileSync(join(place.own, path), text)
    }
    const version = await run({ ...python, args: ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'] }) // prettier-ignore
    plant(`.local/lib/python${version.trim()}/site-packages/usercustomize.py`, 'print("PLANTED")')
    plant('colorsys.py', 'print("PLANTED")')
    plant('.node_modules/planted/index.js', 'console.log("PLANTED")')
    const code = 'try { require("planted") } catch { console.log("none") }'
    const inNode = { starts: { with: 'node', file: null }, args: ['-e', code] } as const
    const sh = (words: string) => ({ starts: { with: 'itself', file: '/usr/bin/env' }, args: words.split(' ') }) as const // prettier-ignore
    expect(await run(python)).toBe('42\n')
    expect(await run({ ...python, args: ['-m', 'colorsys'] })).toBe('')
    expect(await run(sh('/usr/bin/python3 -m colorsys'))).toBe('')
    expect(await run(inNode)).toBe('none\n')
    expect(await run({ ...sh('node -e'), args: ['node', '-e', code] })).toBe('none\n')
  }, 60_000)

  test('a server in Python answers, with threads, a loop and a program of its own', async () => {
    writeFileSync(join(source, 'server.py'), PYTHON_SERVER)
    await add('snake', { command: 'python3', args: ['server.py'] })
    programs.approve('snake', digest('snake'))
    await list('snake')
    expect(mcpToolsOf(db.sqlite, 'snake').map(({ name }) => name)).toEqual(['work'])
    expect(await call('snake', 'work')).toEqual({ thread: 42, loop: 'served', ran: 'ran', value: VALUE }) // prettier-ignore
  }, 60_000)

  test('the end of Score ends them all', async () => {
    expect(await call('second', 'leave')).toBe('left')
    await programs.close()
    await until(() => processesWith('sleep 7654321').length === 0)
    expect(db.sqlite.prepare('SELECT 1 FROM connector_program_runs').all()).toEqual([])
    await expect(call('second', 'look')).rejects.toThrow()
  }, 60_000)
})
