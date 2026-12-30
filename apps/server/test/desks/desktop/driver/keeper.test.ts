import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, chmodSync } from 'node:fs' // prettier-ignore
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { createDriverKeeper, type DriverDeps, type DriverKeeper } from '../../../../src/desks/desktop/driver/keeper.ts' // prettier-ignore
import { DRIVER_PIN } from '../../../../src/desks/desktop/driver/pin.ts'
import { DeskError } from '../../../../src/desks/types.ts'
import { dir } from '../../../db-helpers.ts'
import { fakeNet, redirect, type Answer, type FakeSocket } from '../../../net/pinned-helpers.ts'
import { entries, PROGRAM, release, tar, TOP } from './made-up-release.ts'

// NEW LD-14 to LD-17: the program that operates a desktop, from a made-up server. No socket is opened and nothing is started.

const THERE = 'https://files.example/a/file?signature=made-up'
const { archive, pin } = release()
const head = (length: number) => `HTTP/1.1 200 OK\r\ncontent-length: ${length}\r\n\r\n`
const whole = (socket: FakeSocket, bytes = archive) => socket.reply(head(bytes.length), bytes)

function world(
  files: Answer = (_, socket) => whole(socket),
  more: Partial<DriverDeps> = {},
  to = THERE,
) {
  const home = mkdtempSync(join(dir, 'driver-'))
  const net = fakeNet({
    answer: (request, socket) =>
      request.includes('host: pages.example') || request.includes('Host: pages.example')
        ? socket.reply(redirect(to))
        : files(request, socket),
  })
  const errors: unknown[] = []
  const deps = { home, pin, net: net.net, fits: true, onError: (e: unknown) => errors.push(e), ...more } // prettier-ignore
  const keeper = createDriverKeeper(deps)
  const folder = join(home, 'desktop-driver')
  const kept = () => (existsSync(folder) ? readdirSync(folder) : [])
  const again = () => createDriverKeeper(deps)
  const desk = () => mkdtempSync(join(home, 'desk-'))
  return { home, net, keeper, kept, again, desk, errors, file: join(folder, 'driver-1.0.0') }
}
const settled = (keeper: DriverKeeper) =>
  expect.poll(() => keeper.now().state, { timeout: 5000 }).not.toBe('downloading')

async function fails(at: ReturnType<typeof world>, reason: RegExp) {
  at.keeper.fetch()
  await settled(at.keeper)
  const now = at.keeper.now()
  expect(now).toEqual({
    ...{ state: 'failed', got: 0, short: expect.any(String) as string },
    reason: expect.stringMatching(reason) as string,
  })
  // For a row: one short sentence, which the long one begins with.
  const short = 'short' in now ? now.short : ''
  expect(short).toMatch(/^[^.]{10,60}\.$/)
  expect(now.reason).toContain(short.slice(0, -1))
  expect(at.kept()).toEqual([])
  const desk = at.desk()
  await expect(at.keeper.give(desk)).rejects.toThrow(DeskError)
  expect(readdirSync(desk)).toEqual([])
  expect(at.errors).toEqual([])
}

test('only a press gets it; then it is there, for this Score and the next, and each start has a compared copy', async () => {
  const at = world()
  expect(at.keeper.now().state).toBe('not_set_up')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(at.net.lookups).toEqual([])
  at.keeper.fetch()
  expect(at.keeper.now().state).toBe('downloading')
  expect(at.keeper.problem()).toMatch(/still getting/)
  await settled(at.keeper)
  expect(at.keeper.now()).toEqual({ state: 'ready', reason: null, got: archive.length })
  expect(at.kept()).toEqual(['driver-1.0.0'])
  expect(statSync(at.file).mode & 0o777).toBe(0o500)
  expect(at.net.greeted).toEqual(['pages.example', 'files.example'])
  const next = at.again()
  expect(next.problem()).toBeNull()
  const copy = await next.give(at.desk())
  expect(readFileSync(copy).equals(PROGRAM)).toBe(true)
  expect(statSync(copy).mode & 0o777).toBe(0o500)
  at.keeper.fetch()
  expect(at.net.lookups).toHaveLength(2)
})

test('what goes out names neither Score nor anything of this computer', async () => {
  const at = world()
  at.keeper.fetch()
  await settled(at.keeper)
  for (const { sent } of at.net.sockets) {
    expect(sent).not.toMatch(/score|cookie|authorization|user-agent|referer/i)
    expect(sent.split('\r\n')[0]).toMatch(
      /^GET \/(made\/up\/driver\.tar\.gz|a\/file\?signature=made-up) HTTP/,
    )
  }
})

// The real release as a file, which is never fetched here: only whoever has it names it.
const REAL = process.env.SCORE_TEST_DESKTOP_ARCHIVE
test.skipIf(!REAL)(
  'what Score knows of the real release fits it',
  async () => {
    const { origin } = DRIVER_PIN
    const bytes = readFileSync(REAL!)
    const { net } = fakeNet({
      answer: (request, socket) =>
        request.includes(new URL(origin).host + '\r\n')
          ? socket.reply(redirect(DRIVER_PIN.leadsTo + '/a'))
          : whole(socket, bytes),
    })
    const at = world(undefined, { net, pin: DRIVER_PIN })
    at.keeper.fetch()
    await expect.poll(() => at.keeper.now().state, { timeout: 30_000 }).toBe('ready')
    expect(at.kept()).toEqual(['driver-0.86.0'])
  },
  40_000,
)

test('two presses at once are one download', async () => {
  const at = world()
  at.keeper.fetch()
  at.keeper.fetch()
  await settled(at.keeper)
  at.keeper.fetch()
  expect(at.net.lookups).toEqual(['pages.example', 'files.example'])
  expect(at.keeper.now().state).toBe('ready')
})

test('another file of the same size, and one that is too long, are never unpacked', async () => {
  const other = Buffer.from(archive)
  other[other.length - 1]! ^= 1
  await fails(
    world((_, socket) => whole(socket, other)),
    /isn’t the one Score expects/,
  )
  await fails(
    world((_, socket) => whole(socket, Buffer.concat([archive, other]))),
    /isn’t the one Score expects/,
  )
})

test('half a download: broken off, or said to be whole', async () => {
  const half = archive.subarray(0, archive.length >> 1)
  await fails(world((_, socket) => socket.reply(head(archive.length), half, null)), /connection to GitHub broke/) // prettier-ignore
  await fails(
    world((_, socket) => whole(socket, half)),
    /isn’t the one Score expects/,
  )
})

test('another address than the one that Score knows is never asked', async () => {
  const elsewhere = ['https://elsewhere.example/file', 'http://files.example/file', 'https://files.example.elsewhere.example/', 'https://files.example:8443/', 'https://a:b@files.example/', '/file', ''] // prettier-ignore
  for (const to of elsewhere) {
    const at = world(undefined, {}, to)
    await fails(at, /address it doesn’t know/)
    expect(at.net.lookups).toEqual(['pages.example'])
  }
  // Nor does the second one lead any further.
  const at = world((_, socket) => socket.reply(redirect(THERE)))
  await fails(at, /didn’t give the file \(302\)/)
  expect(at.net.lookups).toHaveLength(2)
})

test('no network, and an answer that isn’t the file', async () => {
  const net = fakeNet({ names: {} }).net
  await fails(world(undefined, { net }), /couldn’t reach GitHub/)
  await fails(world((_, socket) => socket.reply('HTTP/1.1 503 No\r\ncontent-length: 0\r\n\r\n')), /503/) // prettier-ignore
})

test('a full disk, at any piece of the archive or of the program', async () => {
  for (const nth of [1, 2, 3]) {
    let written = 0
    const write: DriverDeps['write'] = async (file, piece) => {
      if ((written += 1) === nth) throw Object.assign(new Error('made up'), { code: 'ENOSPC' })
      await file.writeFile(piece)
    }
    const at = world((_, socket) => socket.reply(head(archive.length), archive.subarray(0, 50), archive.subarray(50)), { write }) // prettier-ignore
    await fails(at, /disk is full/)
    // The next press may go well.
    at.keeper.fetch()
    await settled(at.keeper)
    expect(at.keeper.now().state).toBe('ready')
  }
})

test('an archive that Score would know, but with a link, another program or no archive at all', async () => {
  const linked = [...entries(), { name: TOP + '/link', type: '2', link: '/etc/passwd' }]
  const swapped = entries().map((one) => one.name === TOP + '/driver' ? { ...one, content: Buffer.alloc(PROGRAM.length) } : one) // prettier-ignore
  for (const bytes of [gzipSync(tar(linked)), gzipSync(tar(swapped)), Buffer.from('no archive')]) {
    const made = release(bytes)
    await fails(
      world((_, socket) => whole(socket, bytes), { pin: made.pin }),
      /isn’t the one Score expects/,
    )
  }
})

test('another kind of computer asks nobody', async () => {
  const at = world(undefined, { fits: false })
  await fails(at, /this kind of computer/)
  expect(at.net.lookups).toEqual([])
})

test('changed on the disk: found at the next start, not started, and removed', async () => {
  const at = world()
  at.keeper.fetch()
  await settled(at.keeper)
  chmodSync(at.file, 0o700)
  const changed = Buffer.from(PROGRAM)
  changed[20]! ^= 1
  writeFileSync(at.file, changed)
  const next = at.again()
  const desk = at.desk()
  await expect(next.give(desk)).rejects.toThrow(/isn’t as it was/)
  expect([readdirSync(desk), at.kept()]).toEqual([[], []])
  expect(next.problem()).toMatch(/Set it up again/)
})

test('what a stop of Score left half done goes at the next start, and it isn’t got by itself', () => {
  const at = world()
  mkdirSync(join(at.home, 'desktop-driver'))
  for (const name of ['archive-1.part', 'driver-0.9.0']) writeFileSync(join(at.home, 'desktop-driver', name), 'half') // prettier-ignore
  writeFileSync(at.file, 'short')
  expect(at.again().now().state).toBe('not_set_up')
  expect(at.kept()).toEqual([])
  expect(at.net.lookups).toEqual([])
})

test('removed: also while it is on its way, and it can be got again', async () => {
  let hold = true
  const at = world((_, socket) => (hold ? socket.reply(head(archive.length), archive.subarray(0, 50)) : whole(socket))) // prettier-ignore
  at.keeper.fetch()
  await expect.poll(() => at.keeper.now().got).toBe(50)
  await at.keeper.remove()
  expect([at.keeper.now().state, at.kept()]).toEqual(['not_set_up', []])
  hold = false
  at.keeper.fetch()
  await settled(at.keeper)
  expect(at.keeper.now().state).toBe('ready')
  await at.keeper.remove()
  expect([at.keeper.now().state, at.kept()]).toEqual(['not_set_up', []])
})

test('Score closes in the middle: nothing half is left, and nothing begins any more', async () => {
  const at = world((_, socket) => socket.reply(head(archive.length), archive.subarray(0, 50)))
  at.keeper.fetch()
  await expect.poll(() => at.keeper.now().got).toBe(50)
  await at.keeper.close()
  expect(at.kept()).toEqual([])
  at.keeper.fetch()
  expect(at.keeper.now().state).toBe('not_set_up')
})

test('while it is removed nothing starts, what uses it is turned off first, and a start in the middle finds nothing wrong', async () => {
  const at = world()
  at.keeper.fetch()
  await settled(at.keeper)
  for (const when of ['before', 'meanwhile'] as const) {
    if (at.keeper.now().state !== 'ready') {
      at.keeper.fetch()
      await settled(at.keeper)
    }
    const desk = at.desk()
    const early = when === 'before' ? at.keeper.give(desk).catch((e: unknown) => e) : null
    let there = false
    const removal = at.keeper.remove(async () => {
      expect(at.keeper.now().state).toBe('not_set_up')
      expect(at.keeper.problem()).toMatch(/isn’t set up/)
      await expect(at.keeper.give(at.desk())).rejects.toThrow(/isn’t set up/)
      there = existsSync(at.file)
      if (early) expect(String(await early)).toMatch(/isn’t set up/)
    })
    // A press meanwhile gets nothing.
    at.keeper.fetch()
    await removal
    expect(there).toBe(true)
    expect(readdirSync(desk)).toEqual([])
    expect([at.keeper.now().state, at.kept()]).toEqual(['not_set_up', []])
  }
})

test('when what uses it can’t be turned off it stays, and can be removed later', async () => {
  const at = world()
  at.keeper.fetch()
  await settled(at.keeper)
  const failing = at.keeper.remove(() => Promise.reject(new Error('The disk is full')))
  await expect(failing).rejects.toThrow('The disk is full')
  expect([at.keeper.now().state, at.keeper.problem()]).toEqual(['ready', null])
  await at.keeper.remove()
  expect(at.kept()).toEqual([])
})
