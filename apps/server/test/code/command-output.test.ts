import { CODE_OUTPUT_MAX_BYTES } from '@score/contract'
import { expect, test } from 'vitest'
import { madeUpKey } from '../score/files-helpers.ts'
import { serve, world } from './command-helpers.ts'
import { AGENT, TWIN } from './helpers.ts'

// RT.U4-3: what a command prints, stored and handed to the page.

const started = () => {
  const all = world()
  const server = serve(all)
  const run = async (line: string) => (await all.soon(server.commands.runLine(AGENT, line))).id
  const read = async (id: string) => {
    await all.clock.pass(60_000)
    return all.soon(server.commands.rest(AGENT, id, 0))
  }
  return { ...all, server, run, read }
}

test('100 MB without a line break is cut, and never in the middle of a character', async () => {
  const { docker, run, read } = started()
  const million = Buffer.alloc(1_000_000, 'x')
  const flood = Array.from({ length: 100 }, (): ['out', Buffer] => ['out', million])
  docker.program = () => ({ ms: 5, code: 0, output: flood })
  const cut = await read(await run('yes'))
  expect(cut).toMatchObject({ state: 'ended', code: 0, cut: true })
  expect(Buffer.byteLength(cut.piece)).toBe(CODE_OUTPUT_MAX_BYTES)

  // Three bytes each, so the limit falls into one.
  const wide = Buffer.from(`aa${'€'.repeat(200_000)}`)
  docker.program = () => ({ ms: 5, code: 0, output: [['out', wide]] })
  const { piece } = await read(await run('cat wide'))
  expect(piece).toMatch(/^aa€+$/)
  expect(CODE_OUTPUT_MAX_BYTES - Buffer.byteLength(piece)).toBe(2)
})

test('a clipboard code, colours, turned text, a key and half a key do no harm', async () => {
  const { soon, clock, docker, server, events, run, read } = started()
  const key = madeUpKey('Zz9')
  const evil = `\u001b]52;c;ZXZpbA==\u0007\u001b[31mred\u001b[0m a\u202eb ${key}\n${key.slice(0, 30)}`
  docker.program = () => ({ ms: Infinity, code: 0, output: [['out', Buffer.from(evil)]] })
  const id = await run('cat evil')
  await clock.pass(60_000)
  await soon(server.commands.stop(AGENT, id))
  expect((await read(id)).piece).toBe('red ab [redacted]\n')
  // Not a word of it is in an event.
  expect(events.length).toBeGreaterThan(2)
  for (const event of events)
    expect(Object.keys(event).sort()).toEqual(['at', 'folder', 'id', 'type'])
})

test('it comes while the command runs, from where the page is, with at most four events in a second', async () => {
  const { soon, clock, docker, server, events, run } = started()
  const later = Array.from({ length: 400 }, (_, n): [number, 'out', Buffer] => [
    n * 10,
    'out',
    Buffer.from(`line ${n}\n`),
  ])
  docker.program = () => ({ ms: 4100, code: 3, output: [], later })
  const id = await run('pnpm test')
  // The same folder by another name, opened while it runs.
  await soon(server.commands.list(TWIN))
  let seen = ''
  const lengths = new Set<number>()
  for (let n = 0; n < 12; n += 1) {
    await clock.pass(500)
    const rest = await soon(server.commands.rest(AGENT, id, seen.length))
    expect(rest.from).toBe(seen.length)
    seen += rest.piece
    lengths.add(seen.length)
  }
  expect(seen).toBe(Array.from({ length: 400 }, (_, n) => `line ${n}\n`).join(''))
  expect(lengths.size).toBeGreaterThan(5)
  const end = await soon(server.commands.rest(AGENT, id, 1_000_000))
  expect(end).toMatchObject({ from: 0, piece: seen, state: 'ended', code: 3, cut: false })
  for (const ref of [AGENT, TWIN]) {
    const times = events.filter(({ folder }) => folder === ref).map((event) => event.at)
    expect(times.length).toBeGreaterThan(8)
    // The start and the end count too.
    times.forEach((time, n) => expect((times[n + 4] ?? Infinity) - time).toBeGreaterThan(1000))
  }
})
