import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { allow, cardOf, press, serve, world, type World } from './helpers.ts'

// What an agent can put into the file and the commits that Score's own Git takes over (review of RT.U4-5): a way to another
// repository, and commits made to use up the memory, the disk or the time of this computer.

/** Changes the file between the end of the box and Score's look at it. */
function swap(at: World, work: (file: string) => void) {
  const run = at.box.run
  at.box.run = async (request) => {
    const end = await run(request)
    const folder = path.join(at.at.own, '.git/score-transfer')
    if (fs.existsSync(folder))
      for (const name of fs.readdirSync(folder)) work(path.join(folder, name))
    return end
  }
}
const copyOf = (at: World) => path.join(at.home, 'code', `${at.folder.key}.git`)
/** Files of the clean copy with something of a commit in them. */
const objects = (at: World) =>
  fs
    .readdirSync(path.join(copyOf(at), 'objects'), { recursive: true, encoding: 'utf8' })
    .filter((name) => /(?:pack|idx|rev|promisor|tmp_.*|\/[0-9a-f]{38})$/.test(name))
    .filter((name) => name !== 'pack')

test('a file that names a repository instead of being a bundle opens none, whatever that one has', async () => {
  const at = world()
  const server = serve(at)
  // With the same commit, so that nothing but the look at the file is in the way.
  const other = path.join(at.at.outside, 'private')
  gitIn(at.at.home, ['clone', '-q', at.at.own, other])
  for (const text of [`gitdir: ${other}/.git\n`, `gitdir: ${at.at.own}/.git\n`, '', '# v2 git']) {
    const run = at.box.run
    swap(at, (file) => fs.writeFileSync(file, text))
    expect(await refusal(press(server, 'push', at)), text).toMatch(/didn’t take these commits over/)
    at.box.run = run
  }
  expect(objects(at)).toEqual([])
  expect(server.asks.list()).toEqual([])
})

test('commits that weren’t taken over leave nothing on the disk, and neither does a use that was cut off', async () => {
  const at = world()
  const server = serve(at)
  at.commit('big.bin', randomBytes(300_000))
  const run = at.box.run
  swap(at, (file) => {
    const bytes = fs.readFileSync(file)
    bytes[bytes.length - 5]! ^= 1
    fs.writeFileSync(file, bytes)
  })
  expect(await refusal(press(server, 'push', at))).toMatch(/didn’t take these commits over/)
  expect(objects(at)).toEqual([])
  at.box.run = run
  // One that says that something is missing in it: Git keeps the rest of it.
  swap(at, (file) => {
    fs.rmSync(file)
    at.run('bundle', 'create', '-q', file, '--filter=blob:none', 'refs/heads/main')
  })
  expect(await refusal(press(server, 'push', at))).toMatch(/didn’t take these commits over/)
  expect(objects(at)).toEqual([])
  at.box.run = run
  for (const name of ['pack/tmp_pack_x', 'pack/.tmp-1-pack-x.pack', 'maintenance.lock'])
    fs.writeFileSync(path.join(copyOf(at), 'objects', name), 'x')
  const ask = await press(server, 'push', at)
  expect(objects(at).filter((name) => /tmp/.test(name))).toEqual([])
  expect(fs.existsSync(path.join(copyOf(at), 'objects/maintenance.lock'))).toBe(false)
  expect((await allow(server, ask)).state).toBe('ok')
  expect(server.errors).toEqual([])
})

/** A pack whose second text is `times` 16 MB long and takes a few bytes: it only says "the first one again". */
function smallPackWithLargeText(times: number): Buffer {
  const number = (n: number) => {
    const out: number[] = []
    for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128)
    return Buffer.from([...out, n])
  }
  const head = (type: number, size: number) => {
    const rest = Math.floor(size / 16)
    const first = (type << 4) | (size % 16)
    return rest === 0
      ? Buffer.from([first])
      : Buffer.concat([Buffer.from([first | 128]), number(rest)])
  }
  const text = Buffer.alloc(16 * 1024 * 1024)
  const id = createHash('sha1').update(`blob ${text.length}\0`).update(text).digest()
  const again = Array.from({ length: times }, () => Buffer.from([0xf0, 0xff, 0xff, 0xff]))
  const change = Buffer.concat([number(text.length), number(0xffffff * times), ...again])
  const all = Buffer.concat([
    ...[Buffer.from('PACK'), Buffer.from([0, 0, 0, 2, 0, 0, 0, 2])],
    ...[head(3, text.length), deflateSync(text)],
    ...[head(7, change.length), id, deflateSync(change)],
  ])
  return Buffer.concat([all, createHash('sha1').update(all).digest()])
}

test('a file of 16 KB that asks for gigabytes of memory is refused before Git takes them', async () => {
  const at = world()
  const server = serve(at)
  const pack = smallPackWithLargeText(50)
  expect(pack.length).toBeLessThan(20_000)
  swap(at, (file) =>
    fs.writeFileSync(
      file,
      Buffer.concat([Buffer.from(`# v2 git bundle\n${at.head()} refs/heads/main\n\n`), ...[pack]]),
    ),
  )
  expect(await refusal(press(server, 'push', at))).toMatch(/attempting to allocate .* over limit/)
  expect(objects(at)).toEqual([])
})

test('what is pulled stays packed as it came', async () => {
  const at = world()
  const server = serve(at)
  at.run('push', '-q', at.bare, 'main')
  expect((await allow(server, await press(server, 'pull', at))).state).toBe('ok')
  expect(objects(at).filter((name) => /^[0-9a-f]{2}\//.test(name))).toEqual([])
  expect(objects(at).some((name) => name.endsWith('.pack'))).toBe(true)
})

test('folders in folders with billions of names: Git is ended once there is more than a card can take', async () => {
  const at = world()
  const server = serve(at)
  let id = gitIn(at.at.own, ['hash-object', '-w', '--stdin'], 'x').trim()
  for (let n = 0; n < 9; n += 1) {
    const kind = n === 0 ? '100644 blob' : '040000 tree'
    const names = Array.from({ length: 12 }, (_, name) => `${kind} ${id}\t${name}\n`)
    id = gitIn(at.at.own, ['mktree'], names.join('')).trim()
  }
  at.run('update-ref', 'refs/heads/main', at.run('commit-tree', id, '-m', 'x').trim())
  const start = performance.now()
  expect(await refusal(press(server, 'push', at))).toMatch(/too large to show here/)
  // It took minutes, and 20 GB of memory: the less time, the less of it.
  expect(performance.now() - start).toBeLessThan(8000)
  expect(server.asks.list()).toEqual([])
}, 30_000)

test('one text full of keys at thousands of paths: the card is there soon', async () => {
  const at = world()
  const server = serve(at)
  const key = ['ghp', 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gH5'].join('_')
  const text = gitIn(at.at.own, ['hash-object', '-w', '--stdin'], `${key}\n`.repeat(150_000)).trim()
  const names = Array.from({ length: 40_000 }, (_, n) => `100644 ${text}\tf${n}\n`)
  gitIn(at.at.own, ['update-index', '--add', '--index-info'], names.join(''))
  at.run('commit', '-qm', 'x')
  const start = performance.now()
  const card = cardOf(await press(server, 'push', at))
  expect([card.files, card.keys.length, card.searchedAll]).toEqual([40_001, 100, false])
  // It took 9 s and more, with nothing else of Score getting its turn.
  expect(performance.now() - start).toBeLessThan(6000)
}, 60_000)

test('a branch whose name has something that can’t be seen is not asked about', async () => {
  const at = world()
  const server = serve(at)
  for (const branch of ['main\u200b', 'ma\u202ein', 'main\u3164', 'x\u{e0061}']) {
    at.run('checkout', '-q', '-b', branch)
    for (const way of ['push', 'pull'] as const)
      expect(await refusal(press(server, way, at, branch))).toMatch(/^409 .*can’t be seen/)
  }
  expect(server.asks.list()).toEqual([])
})

test('a key in a name, a header or a message in another encoding is found, and a commit without a visible word is written out', async () => {
  const key = ['ghp', 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gH5'].join('_')
  const cardWith = async (who: string, header: string, message: string) => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir)
    const at = world()
    const raw = path.join(at.at.home, 'raw')
    const tree = at.run('rev-parse', 'HEAD^{tree}').trim()
    const by = '<b@example.com> 1700000000 +0000'
    fs.writeFileSync(
      raw,
      `tree ${tree}\nparent ${at.head()}\nauthor ${who} ${by}\ncommitter b ${by}\n${header}\n${message}`,
    )
    const id = at.run('hash-object', '-t', 'commit', '--literally', '-w', raw).trim()
    at.run('update-ref', 'refs/heads/main', id)
    const card = cardOf(await press(serve(at), 'push', at))
    expect(JSON.stringify(card)).not.toContain(key)
    const where = card.keys.map(({ path: name, line }) => `${name.replace(id.slice(0, 10), '…')}: ${line}`) // prettier-ignore
    return { where, subject: card.commits[0]!.subject }
  }
  const { where } = await cardWith(key, '', 'x\n')
  expect(where).toEqual(['Names in commit …: null'])
  expect((await cardWith('b', `note ${key}\n`, 'x\n')).where).toEqual(['Names in commit …: null'])
  expect((await cardWith('b', 'encoding UTF-16\n', `x\n\nab ${key}\n`)).where).toEqual([
    'Message of commit …: 3',
  ])
  expect(await cardWith('b', '', '\u200b\u3164\n')).toEqual({
    ...{ where: [], subject: '\\u{200b}\\u{3164}' },
  })
})
