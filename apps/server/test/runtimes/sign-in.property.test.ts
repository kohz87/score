import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import type { CodingSignedIn } from '@score/contract'
import type { CliLocator } from '../../src/runtimes/coding/cli.ts'
import type { CliOutcome, SpawnOptions } from '../../src/runtimes/coding/process.ts'
import { CodingSignIn } from '../../src/runtimes/coding/sign-in.ts'

// RT.CX-1: in any order of starts, cancels, looks, endings and a stop of the server, one sign-in runs at a time and none is
// left. The program is made up here; real processes are in sign-in.test.ts.

const ADDRESS = 'https://auth.openai.com/codex/device'
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

function world() {
  const programs: {
    alive: boolean
    stopped: boolean
    print(line: string): void
    exit(code: number | null, stderr?: string): void
  }[] = []
  const state = { signedIn: 'signed_out' as CodingSignedIn, asked: 0 }
  const locator = {
    detect: async () => ({ state: 'ready', version: '1', message: null }),
    signedIn: async () => {
      state.asked += 1
      await settle()
      return state.signedIn
    },
    nativeCommand: () => ({ ok: true, file: '/made/up', args: [] }),
    childEnv: () => ({}),
  } as unknown as CliLocator
  const spawn = (options: SpawnOptions) => {
    let finish: (outcome: CliOutcome) => void = () => undefined
    const done = new Promise<CliOutcome>((resolve) => (finish = resolve))
    const program = {
      alive: true,
      stopped: false,
      print: (line: string) => void (program.alive && options.parser.parse(line)),
      exit(exitCode: number | null, stderr = '') {
        if (!program.alive) return
        program.alive = false
        finish({ exitCode, stderr, spawnError: null, stopped: null, groupGone: true } as CliOutcome)
      },
    }
    programs.push(program)
    // Ends a moment after it is told to, as a real one does.
    const stop = () => {
      program.stopped = true
      setImmediate(() => program.exit(null))
    }
    return { pid: 0, done, stop }
  }
  return { programs, state, signIn: new CodingSignIn({ locator, spawn }) }
}

const step = fc.oneof(
  fc.record({ kind: fc.constantFrom('start', 'cancel', 'cancelOld', 'look', 'settle', 'close') }),
  fc.record({ kind: fc.constant('print'), line: fc.constantFrom(ADDRESS, 'ABCD-12345', 'x://y') }),
  fc.record({ kind: fc.constant('exit'), code: fc.constantFrom(0, 1) }),
)

test('one at a time, nothing left behind, and a code only while its sign-in waits', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
      const { programs, state, signIn } = world()
      const waiting: Promise<unknown>[] = []
      let old: string | undefined
      let closed = false
      const alive = () => programs.filter((program) => program.alive).length
      for (const at of steps) {
        const before = programs.length
        if (at.kind === 'start') waiting.push(signIn.start().catch(() => undefined))
        else if (at.kind === 'settle') await settle()
        else if (at.kind === 'close') {
          await signIn.close()
          closed = true
        } else if (at.kind === 'print') programs.at(-1)?.print((at as { line: string }).line)
        else if (at.kind === 'exit') {
          const { code } = at as { code: number }
          if (code === 0 && alive()) state.signedIn = 'signed_in'
          programs.at(-1)?.exit(code)
          // Signed out again, so that another one can start.
          if (code === 0) setImmediate(() => setImmediate(() => (state.signedIn = 'signed_out')))
        } else {
          const { run } = await signIn.view(true)
          if (at.kind === 'cancelOld') {
            const stopped = programs.map((program) => program.stopped)
            if (old && old !== run?.id) {
              signIn.cancel(old)
              expect(programs.map((program) => program.stopped)).toEqual(stopped)
            }
          }
          if (at.kind === 'cancel' && run) signIn.cancel(run.id)
          if (run) old ??= run.id
          if (run?.state === 'waiting') expect(alive()).toBe(1)
          if (alive() === 0) expect(JSON.stringify(run)).not.toContain('ABCD-12345')
        }
        expect(alive()).toBeLessThanOrEqual(1)
        if (closed) {
          expect(alive()).toBe(0)
          expect(programs.length).toBe(before)
        }
      }
      await signIn.close()
      await Promise.all(waiting)
      expect(alive()).toBe(0)
      expect(JSON.stringify(await signIn.view())).not.toContain('ABCD-12345')
    }),
    { numRuns: 400 },
  )
}, 60_000)

test('many starts at once make one program, and one that is signed in is never signed out by a start', async () => {
  const { programs, state, signIn } = world()
  await Promise.all(Array.from({ length: 8 }, () => signIn.start()))
  expect(programs).toHaveLength(1)
  signIn.cancel((await signIn.view()).run!.id)
  await signIn.close()

  const other = world()
  other.state.signedIn = 'signed_in'
  await expect(other.signIn.start()).rejects.toMatchObject({ status: 409 })
  expect(other.programs).toHaveLength(0)
  expect(state.asked).toBeGreaterThan(0)
})

test('a Cancel that names an earlier sign-in leaves the newer one alone', async () => {
  const { programs, signIn } = world()
  await signIn.start()
  const { id } = (await signIn.view()).run!
  signIn.cancel(id)
  await vi.waitFor(async () => expect((await signIn.view()).run?.state).toBe('ended'))
  await signIn.start()
  signIn.cancel(id)
  expect(programs.map((program) => program.stopped)).toEqual([true, false])
  expect((await signIn.view()).run?.state).toBe('starting')
  await signIn.close()
})
