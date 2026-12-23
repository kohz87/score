import fc from 'fast-check'
import { linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  createDiskGuard,
  DISK_FREE_MIN_BYTES,
  DISK_FULL,
  folderFull,
  FREE_EVERY_MS,
  realDisk,
  SIZE_EVERY_MS,
  SLACK_BYTES,
  type Disk,
} from '../../src/runtimes/score/sandbox/disk-guard.ts'
import type { SandboxEnd } from '../../src/runtimes/score/tools/sandbox.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { createLocalSandbox } from '../../src/runtimes/score/sandbox/local-run.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn, shell } from './docker-made-up.ts'
import { folder } from './files-helpers.ts'
import { LocalRows, localServer, localShell, MadeUpComputer } from './local-made-up.ts'

// R3-4i: a command that fills its folder or the disk is ended, and the agent is told why. The disk is made up.

const GB = 1024 ** 3
const LIMIT = 5 * GB
const cut = { out: Buffer.from('so far'), err: Buffer.alloc(0), cut: true } as const

/** A command that runs for `ms` and writes `perSecond`, on a disk with so much in the folder and so much free. */
function world(at: { used: number; free: number; perSecond: number; ms: number; look?: number }) {
  const clock = new MadeUpClock()
  const errors: unknown[] = []
  let ended = Number.POSITIVE_INFINITY
  const written = () => (Math.min(clock.time, ended) / 1000) * at.perSecond
  const disk: Disk = {
    free: () => Promise.resolve(at.free - written()),
    async size() {
      if (at.look) await clock.after(at.look)
      return at.used + written()
    },
  }
  const guard = createDiskGuard({
    ...{ clock, maxBytes: LIMIT, disk },
    onError: (error) => errors.push(error),
  })
  const command = async (signal: AbortSignal): Promise<SandboxEnd> => {
    const over = await clock.sleep(at.ms, signal).then(
      () => true,
      () => false,
    )
    ended = clock.time
    return over ? { kind: 'exited', code: 0, ...cut } : { kind: 'stopped', ...cut }
  }
  const run = (signal = new AbortController().signal) =>
    clock.until(guard.around('/work/a', signal, command))
  return { clock, guard, run, written, errors, disk }
}

test('a command that writes past the limit of the folder is ended and says so', async () => {
  const { run, written } = world({ used: GB, free: 100 * GB, perSecond: GB / 4, ms: 3_600_000 })
  expect(await run()).toEqual({ kind: 'stopped', ...cut, why: folderFull(LIMIT) })
  expect(folderFull(LIMIT)).toContain('its limit of 5 GB')
  // One look late at the most.
  expect(GB + written()).toBeLessThanOrEqual(LIMIT + (SIZE_EVERY_MS / 1000) * (GB / 4))
})

test('a disk that runs full ends it within a second', async () => {
  const { run, written } = world({ used: 0, free: 6 * GB, perSecond: GB / 4, ms: 3_600_000 })
  expect(await run()).toMatchObject({ kind: 'stopped', why: DISK_FULL })
  expect(6 * GB - written()).toBeGreaterThanOrEqual(
    DISK_FREE_MIN_BYTES - (2 * FREE_EVERY_MS * GB) / 4000,
  )
})

test('whatever it writes: a small command is left alone, a large one is ended soon (property)', async () => {
  const seen = { left: 0, ended: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        used: fc.integer({ min: 0, max: 7 * GB }),
        free: fc.integer({ min: 0, max: 20 * GB }),
        perSecond: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: GB / 8 })),
        ms: fc.integer({ min: 1, max: 60_000 }),
        look: fc.constantFrom(0, 700),
      }),
      async (at) => {
        const { run, written, clock, errors } = world(at)
        const end = await run()
        const most = at.used > LIMIT ? SLACK_BYTES : LIMIT - at.used
        const spare = Math.max(at.free - DISK_FREE_MIN_BYTES, SLACK_BYTES)
        if (written() <= Math.min(most, spare)) {
          seen.left += 1
          expect(end).toMatchObject({ kind: 'exited' })
        }
        // It never writes for longer than two looks past the first limit it meets.
        const allowed = Math.min(most, spare) + (at.perSecond * (2 * SIZE_EVERY_MS + 1400)) / 1000
        expect(written()).toBeLessThanOrEqual(allowed)
        if (end.kind === 'stopped') {
          seen.ended += 1
          expect(end.why).toMatch(/so Score stopped the command/)
        }
        expect(errors).toEqual([])
        // Nothing goes on looking.
        await clock.pass(60_000)
        expect(errors).toEqual([])
      },
    ),
    { numRuns: 150 },
  )
  expect(seen.left).toBeGreaterThan(20)
  expect(seen.ended).toBeGreaterThan(20)
})

test('a person’s Stop is a plain stop, and a disk that can’t be read stops nothing', async () => {
  const stop = new AbortController()
  const first = world({ used: 0, free: 100 * GB, perSecond: 1, ms: 60_000 })
  void first.clock.after(2_000).then(() => stop.abort())
  expect(await first.run(stop.signal)).toEqual({ kind: 'stopped', ...cut })
  const second = world({ used: 0, free: 100 * GB, perSecond: GB, ms: 60_000 })
  second.disk.free = second.disk.size = () => Promise.reject(new Error('made up'))
  expect(await second.run()).toMatchObject({ kind: 'exited' })
  expect(second.errors).toHaveLength(2)
})

test('both sandboxes end such a command, with the reason, and leave a file request alone', async () => {
  const work = folder('score-guard-')
  const clock = new MadeUpClock()
  const full: Disk = {
    free: () => Promise.resolve(100 * GB),
    size: () => Promise.resolve(clock.time > 3_000 ? 6 * GB : 0),
  }
  const guard = createDiskGuard({ clock, maxBytes: LIMIT, disk: full, onError: () => undefined })
  try {
    const docker = new MadeUpDocker(clock)
    docker.program = () => ({ ms: 60_000, code: 0, output: [] })
    const box = createDockerSandbox(serverOn(docker, new MadeUpRows(docker), { guard }).deps)
    expect(await clock.until(box.run(shell('yes > a')))).toMatchObject({
      ...{ kind: 'stopped', why: folderFull(LIMIT) },
    })
    expect(docker.containers.size).toBe(0)
    const request = { op: 'write', path: 'a', text: 'x', expect: null } as const
    clock.time = 0
    const file = shell('', { program: { kind: 'files', request } })
    expect(await clock.until(box.run(file))).toMatchObject({ kind: 'exited' })
    clock.time = 0
    const plan = { ms: 60_000, code: 0, begins: 'ok' as const, lingers: 0, deaf: 0 }
    const computer = new MadeUpComputer(clock, plan)
    const rows = new LocalRows(computer)
    const local = createLocalSandbox(localServer(computer, rows, { guard }).deps)
    expect(await clock.until(local.run(localShell(work, 'yes > a')))).toMatchObject({
      ...{ kind: 'stopped', why: folderFull(LIMIT) },
    })
    expect(computer.processes.size).toBe(0)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test('the size of a real folder: all of it, hard links once, nothing behind a link', async () => {
  const work = folder('score-size-')
  const other = folder('score-other-')
  try {
    const kb = (n: number) => Buffer.alloc(n * 1024, 'a')
    writeFileSync(join(other, 'large'), kb(4000))
    const none = await realDisk.size(work, new AbortController().signal)
    mkdirSync(join(work, 'a/b'), { recursive: true })
    writeFileSync(join(work, 'a/b/one'), kb(400))
    linkSync(join(work, 'a/b/one'), join(work, 'two'))
    symlinkSync(other, join(work, 'away'))
    symlinkSync(join(other, 'large'), join(work, 'file'))
    const size = (await realDisk.size(work, new AbortController().signal)) - none
    expect(size).toBeGreaterThanOrEqual(400 * 1024)
    expect(size).toBeLessThan(600 * 1024)
    expect(await realDisk.free(work)).toBeGreaterThan(0)
    expect(await realDisk.size(join(work, 'gone'), new AbortController().signal)).toBe(0)
  } finally {
    for (const one of [work, other]) rmSync(one, { recursive: true, force: true })
  }
})
