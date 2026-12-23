import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import { PIECE_MS } from '../../src/runtimes/score/sandbox/clean-pieces.ts'
import {
  createDockerSandbox,
  OUTPUT_MAX_BYTES,
} from '../../src/runtimes/score/sandbox/docker-run.ts'
import { createFakeSandbox } from '../../src/runtimes/score/sandbox/fake-sandbox.ts'
import { createLocalSandbox } from '../../src/runtimes/score/sandbox/local-run.ts'
import type { SandboxProgram, SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn, shell } from './docker-made-up.ts'
import { madeUpKey } from './files-helpers.ts'
import { LocalRows, localServer, localShell, MadeUpComputer } from './local-made-up.ts'

// RT.U4-1b: a person's command that is seen while it runs, and a program with arguments and input but without a shell.

const PERSON = { codeCommandId: 'command' }
const NOTHING = Buffer.alloc(0)
const line = (text: string) => Buffer.from(`${text}\n`)
let clock: MadeUpClock
let docker: MadeUpDocker
let rows: MadeUpRows
beforeEach(() => {
  clock = new MadeUpClock()
  docker = new MadeUpDocker(clock)
  rows = new MadeUpRows(docker)
})
const sandbox = () => createDockerSandbox(serverOn(docker, rows).deps)
function watched(change: Partial<SandboxRequest> = {}) {
  const pieces: { at: number; text: string }[] = []
  const onPiece = (text: string) => void pieces.push({ at: clock.time, text })
  return { pieces, request: shell('work', { for: PERSON, onPiece, ...change }) }
}

test('what a command prints is there while it runs, four times a second at most, and not a second time at the end', async () => {
  const key = madeUpKey('Zz9')
  docker.program = () => ({
    ...{ ms: 2000, code: 3, output: [['out', line('begun')]] },
    later: [
      // Many small pieces, and a key cut over two that are far apart.
      ...Array.from(
        { length: 100 },
        (_, n) => [n * 5, 'out', line(`n${n}`)] as [number, 'out', Buffer],
      ),
      [600, 'err', Buffer.from(`key ${key.slice(0, 20)}`)],
      [1200, 'err', line(key.slice(20))],
      [1900, 'out', Buffer.from('no line end')],
    ],
  })
  const { pieces, request } = watched()
  const end = await clock.until(sandbox().run(request))
  expect(end).toEqual({ kind: 'exited', code: 3, out: NOTHING, err: NOTHING, cut: false })
  const before = pieces.length
  const all = pieces.map(({ text }) => text).join('')
  expect(all).toBe(
    `begun\n${Array.from({ length: 100 }, (_, n) => `n${n}\n`).join('')}key [redacted]\nno line end`,
  )
  expect(pieces[0]!.at).toBeLessThan(PIECE_MS + 10)
  expect(new Set(pieces.slice(0, -1).map(({ at }) => at)).size).toBeLessThanOrEqual(8)
  await clock.pass(10_000)
  expect(pieces).toHaveLength(before)
  expect(docker.containers.size).toBe(0)
})

test.each(['timeout', 'stopped'] as const)(
  'ended by %s: what was printed stays, half a key goes',
  async (kind) => {
    docker.program = () => ({
      ...{ ms: Infinity, code: 0, output: [['out', line('begun')]] },
      later: [[400, 'out', Buffer.from(madeUpKey('Zz9').slice(0, 30))]],
    })
    const { pieces, request } = watched({ timeoutMs: kind === 'timeout' ? 1000 : 60_000 })
    const box = sandbox()
    if (kind === 'stopped') void clock.after(1000).then(() => box.stopCommand('command'))
    const end = await clock.until(box.run(request))
    expect(end).toEqual({ kind, out: NOTHING, err: NOTHING, cut: true })
    expect(pieces.map(({ text }) => text)).toEqual(['begun\n'])
  },
)

test('more than 1 MB without a line’s end is cut, and the program reads on', async () => {
  docker.program = () => ({ ms: 600, code: 0, output: Array.from({ length: 5 }, () => ['out', Buffer.alloc(OUTPUT_MAX_BYTES, 'x')]) }) // prettier-ignore
  const { pieces, request } = watched()
  const end = await clock.until(sandbox().run(request))
  expect(end).toMatchObject({ kind: 'exited', code: 0, cut: true })
  expect(pieces.map(({ text }) => text.length)).toEqual([OUTPUT_MAX_BYTES - 512])
})

test('a listener that throws harms nothing and isn’t asked again', async () => {
  docker.program = () => ({ ms: 900, code: 0, output: [['out', line('a')]], later: [[600, 'out', line('b')]] }) // prettier-ignore
  let asked = 0
  const onPiece = () => {
    asked += 1
    throw new Error('no')
  }
  const end = await clock.until(sandbox().run(shell('work', { for: PERSON, onPiece })))
  expect([end.kind, asked, rows.open()]).toEqual(['exited', 1, []])
})

const program: SandboxProgram = {
  kind: 'program',
  args: ['/usr/bin/git', 'status'],
  stdin: NOTHING,
}

test('neither is for an agent’s call, and neither runs outside Docker (U4-1k)', async () => {
  const onPiece = () => undefined
  const computer = new MadeUpComputer(clock, { ms: 1, code: 0, begins: 'ok', lingers: 0, deaf: 0 })
  const local = createLocalSandbox(localServer(computer, new LocalRows(computer)).deps)
  for (const change of [{ program }, { onPiece }]) {
    for (const box of [sandbox(), createFakeSandbox(clock)])
      expect(await clock.until(box.run(shell('ls', change)))).toEqual({ kind: 'unavailable' })
    for (const owner of [{}, { for: PERSON }])
      expect(await clock.until(local.run(localShell('/w', 'ls', { ...change, ...owner })))).toEqual(
        {
          kind: 'unavailable',
        },
      )
  }
  expect([docker.calls, computer.commands]).toEqual([[], []])
})

test('a program gets its arguments and its input as they are, in the box every command gets (U4-1k)', async () => {
  const word = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 30 }).filter((text) => !text.includes('\0')),
    fc.constantFrom('', '-rf', '--network=host', '$(id)', '; ls', '`id`', "'", '"', 'a\nb', '*'),
  )
  await fc.assert(
    fc.asyncProperty(fc.array(word, { maxLength: 6 }), fc.uint8Array(), async (args, bytes) => {
      const calls = async (asked: SandboxProgram) => {
        const world = new MadeUpDocker(new MadeUpClock())
        const kept = new MadeUpRows(world)
        let stdin: Buffer | null = null
        world.program = (container) => (
          (stdin = container.stdin),
          { ms: 1, code: 0, output: [['out', Buffer.from([0, 255])]] }
        )
        const box = createDockerSandbox(serverOn(world, kept).deps)
        const end = await world.clock.until(box.run(shell('', { for: PERSON, program: asked })))
        const id = [...kept.rows.values()][0]!
        const said = world.calls.map((call) => call.args.map((arg) => arg.replaceAll(id.id, '<id>').replaceAll(id.containerId, '<container>'))) // prettier-ignore
        return { end, said, stdin }
      }
      const input = Buffer.from(bytes)
      const own = await calls({ kind: 'program', args: ['/usr/bin/git', ...args], stdin: input })
      const other = await calls({ kind: 'shell', command: 'ls' })
      // What it printed comes back byte for byte: Git's answers are read by a program.
      expect(own.end).toMatchObject({ kind: 'exited', code: 0, out: Buffer.from([0, 255]) })
      expect(own.stdin).toEqual(input)
      const [create, ...rest] = own.said
      const at = create!.indexOf('--entrypoint')
      expect(create!.slice(at)).toEqual(['--entrypoint', '/usr/bin/git', create![at + 2], ...args])
      // No option more or less than for a command line, and not one word of Docker's for the input.
      expect(create!.slice(0, at)).toEqual(other.said[0]!.slice(0, at))
      expect(create![at + 2]).toBe(other.said[0]![at + 2])
      expect(rest).toEqual(other.said.slice(1))
    }),
    { numRuns: 100 },
  )
  for (const args of [['git'], ['--privileged'], ['/usr/bin/git', 'a\0b']] as [string][])
    expect(await clock.until(sandbox().run(shell('', { for: PERSON, program: { ...program, args } as SandboxProgram })))).toEqual({ kind: 'unavailable' }) // prettier-ignore
  expect(docker.calls).toEqual([])
})

test('the made-up box of fake mode gives pieces and takes input too', async () => {
  const { pieces, request } = watched({
    program: {
      kind: 'program',
      args: ['/bin/cat'],
      stdin: line(`\u001b[1mhello ${madeUpKey('Zz9')}`),
    },
  })
  const end = await createFakeSandbox(clock).run(request)
  expect(end).toEqual({ kind: 'exited', code: 0, out: NOTHING, err: NOTHING, cut: false })
  expect(pieces.map(({ text }) => text)).toEqual(['hello [redacted]\n'])
})
