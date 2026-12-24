import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import { createFileTools, FILE_WORDS } from '../../src/runtimes/score/tools/file-tools.ts'
import { createSeenFiles } from '../../src/runtimes/score/tools/seen-files.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import type { Sandbox } from '../../src/runtimes/score/tools/sandbox.ts'
import {
  body,
  filesIn,
  folder,
  madeUpKey,
  NO_NOTES,
  permission,
  programSandbox,
} from './files-helpers.ts'

let root: string
beforeEach(() => {
  root = folder()
})
const put = (path: string, text: string | Buffer) => writeFileSync(join(root, path), text)
const get = (path: string) => readFileSync(join(root, path), 'utf8')
const error = (text: string) => ({ state: 'error', text })
const READ_FIRST =
  'Read this file first, all of it. If it is too long for one read, change it with edit_file.'
const PRIVATE_KEY = [
  '-----BEGIN PRIVATE KEY-----',
  ...Array.from({ length: 6 }, (_, i) => `Mz${i}k`.repeat(16)),
  'aB3dE5fG7hJ9kL1m',
  '-----END PRIVATE KEY-----',
]

test('read: the lines asked for, where they are and the size, and no path of this computer', async () => {
  put('notes.txt', 'one\ntwo\r\nthree\nfour')
  const files = filesIn(root)
  expect(await files.read('/workspace/notes.txt', 2, 2)).toEqual({
    state: 'ok',
    text: 'notes.txt: lines 2 to 3 of 4, 19 bytes\ntwo\r\nthree\n',
  })
  expect((await files.read('./notes.txt', 4)).text).toMatch(/lines 4 to 4 of 4.*\nfour$/)
  expect((await files.read('notes.txt', 9)).text).toContain('no line 9, it has 4 lines')
  put('empty', '')
  expect((await files.read('empty')).text).toBe('empty: empty, 0 bytes')
  for (const text of [(await files.read('none')).text, (await files.search('one')).text])
    expect(text).not.toContain(root)
  expect(await files.read('none')).toEqual(error(FILE_WORDS.not_found))
})

test('a private key is never read in pieces, by lines or by a search', async () => {
  put('deploy.txt', ['before', ...PRIVATE_KEY, 'after', ''].join('\n'))
  put('tail.txt', [...PRIVATE_KEY.slice(3), 'after'].join('\n'))
  const files = filesIn(root)
  const seen: string[] = []
  for (let line = 1; line <= 4; line++) seen.push((await files.read('deploy.txt', line, 1)).text)
  for (const pattern of ['Mz', 'aB3', '.', '='])
    seen.push((await files.search(pattern)).text, (await files.search(pattern, 'tail.txt')).text)
  for (const line of PRIVATE_KEY.slice(1, -1)) expect(seen.join('\n')).not.toContain(line)
  expect(seen[1]).toContain('(a key of several lines counts as one)')
  expect(seen[2]).toContain('after')
})

test('paths that lead elsewhere and names Score hides are refused before anything runs', async () => {
  const sandbox: Sandbox = {
    run: () => {
      throw new Error('nothing may run')
    },
  }
  const files = filesIn(root, sandbox)
  const outside = error('Use a path inside the workspace.')
  for (const path of ['../x', 'a/../../x', '/etc/passwd', '/workspacex', 'a\0b', '/workspace/..']) {
    expect(await files.read(path)).toEqual(outside)
    expect(await files.write(path, 'x')).toEqual(outside)
  }
  const hidden = error("Score doesn't open this file for an agent.")
  for (const path of ['.env', 'a/.env.local', 'server.pem', '.env/x', 'id_rsa']) {
    expect(await files.read(path)).toEqual(hidden)
    expect(await files.search('x', path)).toEqual(hidden)
    expect(await files.write(path, 'x')).toEqual(hidden)
    expect(await files.edit(path, 'x', 'y')).toEqual(hidden)
  }
  expect((await files.run({ tool: 'shell', command: 'ls', timeoutMs: 1 })).state).toBe('error')
})

test('search: fixed text or a pattern, and what it leaves out', async () => {
  for (const name of ['.git', 'node_modules', 'src']) {
    mkdirSync(join(root, name))
    put(`${name}/a.txt`, 'x = list[0](needle)\nother\n')
  }
  put('server.key', 'needle')
  put('binary', Buffer.from('needle\0'))
  put('large', 'needle'.padEnd(1_000_001))
  put('long', `${madeUpKey('a1')} ${'z'.repeat(3000)} needle`)
  const files = filesIn(root)
  const hit = 'src/a.txt:1: x = list[0](needle)'
  expect((await files.search('needle')).text).toBe(`long:1: [a line of 3048 characters]\n${hit}`)
  for (const pattern of ['list[0](', 'l.st\\[\\d\\]', '^x = ', '(needle)', 'x.*needle'])
    expect((await files.search(pattern, 'src')).text).toBe(hit)
  expect((await files.search('needle', 'src/a.txt')).text).toBe(hit)
  expect(await files.search('needle', 'none')).toEqual(error(FILE_WORDS.not_found))
  put('many', 'needle\n'.repeat(250))
  const many = (await files.search('needle', 'many')).text.split('\n')
  expect(many).toHaveLength(201)
  expect(many.at(-1)).toContain('There may be more')
})

test('a pattern that would run for ever ends', async () => {
  put('a.txt', `${'a'.repeat(60)}!\n`)
  const started = Date.now()
  expect((await filesIn(root).search('^(a+)+$')).text).toContain('There may be more')
  expect(Date.now() - started).toBeLessThan(15_000)
}, 30_000)

test('write: a new file, only what was read, and only while it is unchanged', async () => {
  const files = filesIn(root)
  expect(await files.write('a/b/new.txt', 'one')).toEqual({
    state: 'ok',
    text: 'a/b/new.txt: written, 3 bytes',
  })
  // Whoever wrote it knows it.
  expect((await files.write('a/b/new.txt', 'two')).state).toBe('ok')
  put('old.txt', 'old')
  chmodSync(join(root, 'old.txt'), 0o750)
  expect(await files.write('old.txt', 'new')).toEqual(error(READ_FIRST))
  await files.read('old.txt')
  put('old.txt', 'changed by a command')
  expect(await files.write('old.txt', 'new')).toEqual(error(FILE_WORDS.changed))
  await files.read('old.txt')
  expect((await files.write('old.txt', 'new')).state).toBe('ok')
  expect([get('old.txt'), statSync(join(root, 'old.txt')).mode & 0o777]).toEqual(['new', 0o750])
  // What one run read, another one hasn't.
  expect(await filesIn(root).write('old.txt', 'x')).toEqual(error(READ_FIRST))
  expect(readdirSync(root).sort()).toEqual(['a', 'old.txt'])
})

test('a read that finds the file gone lets the next write make a new one', async () => {
  const files = filesIn(root)
  await files.write('x/a.txt', 'one')
  rmSync(join(root, 'x'), { recursive: true })
  expect(await files.write('x/a.txt', 'two')).toEqual(error(FILE_WORDS.changed))
  expect(existsSync(join(root, 'x'))).toBe(false)
  expect(await files.read('x/a.txt')).toEqual(error(FILE_WORDS.not_found))
  expect((await files.write('x/a.txt', 'two')).state).toBe('ok')
})

test('edit: exactly one place, the rest byte for byte', async () => {
  const text = '\ufeffone\r\ntwo two\naaa\n$& end'
  put('a.txt', text)
  const files = filesIn(root)
  expect(await files.edit('a.txt', 'two', 'x')).toEqual(
    error('The text to replace was found 2 times.'),
  )
  expect((await files.edit('a.txt', 'aa', 'x')).text).toContain('found 2 times')
  expect(await files.edit('a.txt', 'three', 'x')).toEqual(
    error("The text to replace wasn't found."),
  )
  expect((await files.edit('a.txt', '', 'x')).state).toBe('error')
  const after = text.replace('aaa', () => '$&\n$1')
  expect(await files.edit('a.txt', 'aaa', '$&\n$1')).toEqual({
    state: 'ok',
    text: `a.txt: lines 3 to 4 changed, ${Buffer.byteLength(after)} bytes`,
  })
  expect(get('a.txt')).toBe(after)
  // An edit isn't a reading.
  expect(await files.write('a.txt', 'x')).toEqual(error(READ_FIRST))
  const latin = Buffer.from([0x61, 0xe9, 0x62])
  put('latin', latin)
  expect(await files.edit('latin', 'a', 'x')).toEqual(error(FILE_WORDS.binary))
  expect(readFileSync(join(root, 'latin'))).toEqual(latin)
})

test('[redacted] is never added, by a write, an edit or two halves', async () => {
  const key = madeUpKey('b2')
  put('conf', `token = ${key}\nname = one\nhalf = [redac\n`)
  const files = filesIn(root)
  const view = body((await files.read('conf')).text)
  expect(view).toContain('token = [redacted]\n')
  const refused = error(FILE_WORDS.redacted)
  expect(await files.write('conf', view.replace('one', 'two'))).toEqual(refused)
  expect(await files.write('new/conf', view)).toEqual(refused)
  expect(existsSync(join(root, 'new'))).toBe(false)
  expect(await files.edit('conf', 'name = one', 'name = [redacted]')).toEqual(refused)
  // Only the whole file shows this one: neither text holds a mark.
  expect(await files.edit('conf', 'c\n', 'cted]\n')).toEqual(refused)
  expect((await files.edit('conf', 'name = one', 'name = two')).state).toBe('ok')
  expect(get('conf')).toBe(`token = ${key}\nname = two\nhalf = [redac\n`)
  // A file that says so itself may keep saying it.
  put('doc', 'keys show as [redacted]\n')
  await files.read('doc')
  expect((await files.write('doc', 'a key shows as [redacted]\n')).state).toBe('ok')
})

test('open gap: marks are counted, so one moved over a key while another goes is not seen', async () => {
  put('conf', `# [redacted]\ntoken = ${madeUpKey('d4')}\n`)
  const files = filesIn(root)
  await files.read('conf')
  expect((await files.write('conf', 'token = [redacted]\n')).state).toBe('ok')
})

test('exactly 1 MB is read and one byte more is not; binary is no text', async () => {
  put('full', `${'a'.repeat(999_999)}\n`)
  put('over', 'a'.repeat(1_000_001))
  put('binary', Buffer.from([65, 0, 66]))
  const files = filesIn(root)
  expect((await files.read('full')).text).toContain('lines 1 to 1 of 1, 1000000 bytes')
  expect((await files.edit('full', '\n', 'b')).state).toBe('ok')
  expect(statSync(join(root, 'full')).size).toBe(1_000_000)
  expect(await files.read('over')).toEqual(error(FILE_WORDS.too_big))
  expect(await files.write('over', 'x')).toEqual(error(FILE_WORDS.too_big))
  expect(await files.read('binary')).toEqual(error(FILE_WORDS.binary))
})

test('two writes at the same moment: one wins, the other says so', async () => {
  put('a.txt', 'start')
  const [one, two] = [filesIn(root), filesIn(root)]
  await Promise.all([one.read('a.txt'), two.read('a.txt')])
  const ends = await Promise.all([one.write('a.txt', 'one'), two.write('a.txt', 'two')])
  expect(ends.map((end) => end.state).sort()).toEqual(['error', 'ok'])
  expect(ends.find((end) => end.state === 'error')).toEqual(error(FILE_WORDS.changed))
  expect(get('a.txt')).toBe(ends[0]?.state === 'ok' ? 'one' : 'two')
  const made = await Promise.all([one.write('new', 'one'), two.write('new', 'two')])
  expect(made.map((end) => end.state).sort()).toEqual(['error', 'ok'])
  // Two edits of one file are both done, one after the other.
  put('b.txt', 'left right')
  await Promise.all([one.edit('b.txt', 'left', 'L'), two.edit('b.txt', 'right', 'R')])
  expect(get('b.txt')).toBe('L R')
  expect(readdirSync(root).sort()).toEqual(['a.txt', 'b.txt', 'new'])
})

test('two agents asked at once work in one folder: no change of either is lost, whatever they do at the same time (U3-17c)', async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i}.`)
  put('shared.txt', lines.join('\n'))
  // As in Score: one set of tools, two runs.
  const tools = createFileTools({
    ...{ sandbox: programSandbox(root), redactKeys, seen: createSeenFiles(), notes: NO_NOTES },
  })
  const as = (runId: string) => (call: CheckedCall) =>
    tools.run(permission(call, runId, root), new AbortController().signal)
  const [builder, reviewer] = [as('run-builder'), as('run-reviewer')]
  const path = 'shared.txt'
  await Promise.all(
    [builder, reviewer].map((run) => run({ tool: 'read_file', path, offset: 1, limit: 2000 })),
  )
  const edits = await Promise.all(
    lines.map((line, i) =>
      (i % 2 ? builder : reviewer)({ tool: 'edit_file', path, old: line, new: `${line} done` }),
    ),
  )
  expect(edits.map((end) => end.state)).toEqual(lines.map(() => 'ok'))
  expect(get(path)).toBe(lines.map((line) => `${line} done`).join('\n'))
  // Each knows the file as it left it, not as the other one did: neither may put its own in the place of the whole.
  const whole = await Promise.all(
    [builder, reviewer].map((run, i) => run({ tool: 'write_file', path, text: `all ${i}` })),
  )
  expect(whole.filter((end) => end.state === 'ok').length).toBeLessThanOrEqual(1)
  expect(whole.find((end) => end.state === 'error')).toEqual(error(FILE_WORDS.changed))
})

test('a write that is refused or fails leaves no file of its own, and an old one is cleared', async () => {
  const stale = `.score-${'0'.repeat(32)}.tmp`
  const fresh = `.score-${'1'.repeat(32)}.tmp`
  for (const name of [stale, fresh, '.score-mine.tmp']) put(name, 'x')
  for (const name of [stale, '.score-mine.tmp']) utimesSync(join(root, name), 1, 1)
  put('fixed.txt', 'x')
  chmodSync(join(root, 'fixed.txt'), 0o444)
  mkdirSync(join(root, 'closed'), { mode: 0o555 })
  const files = filesIn(root)
  await files.read('fixed.txt')
  expect(await files.write('fixed.txt', 'y')).toEqual(error(FILE_WORDS.denied))
  expect(await files.write('closed/x', 'y')).toEqual(error(FILE_WORDS.denied))
  const left = [fresh, '.score-mine.tmp', 'closed', 'fixed.txt']
  expect(readdirSync(root).sort()).toEqual(left)
})
