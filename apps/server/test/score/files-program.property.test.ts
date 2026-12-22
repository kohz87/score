import fc from 'fast-check'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { FileRequest } from '../../src/runtimes/score/tools/file-request-types.ts'
import {
  answerWord,
  decodeAnswer,
  encodeRequest,
  isBlockedPath,
  relativePath,
} from '../../src/runtimes/score/tools/file-request.ts'
import { FILE_SCRIPT, fileProgram } from '../../src/runtimes/score/tools/file-script.ts'
import { FILE_WORDS } from '../../src/runtimes/score/tools/file-tools.ts'
import { body, filesIn, folder, madeUpKey, runProgram } from './files-helpers.ts'

test('what the model saw comes back byte for byte, or is refused when it would add [redacted] (13 #31)', async () => {
  const line = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 30 }).filter((s) => !/[\n\0]/.test(s)),
    fc.constantFrom('', 'const token = next()', 'a [redacted] mark', '\r', '\ufeff', '"$(x)"'),
  )
  const key = fc
    .string({ unit: fc.constantFrom(...'abcXYZ0189'), minLength: 36, maxLength: 36 })
    .map(madeUpKey)
  const root = folder()
  let refused = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(line, { minLength: 1, maxLength: 12 }),
      fc.option(key, { freq: 2 }),
      fc.nat(12),
      async (lines, planted, where) => {
        const all = planted === null ? lines : lines.toSpliced(where, 0, `k = ${planted} `)
        const text = `${all.join('\n')}.`
        writeFileSync(join(root, 'a.txt'), text)
        const files = filesIn(root)
        const read = await files.read('a.txt')
        const view = body(read.text)
        const end = await files.write('a.txt', view)
        expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe(text)
        if (planted === null) {
          expect(view).toBe(text)
          expect(end.state).toBe('ok')
          return
        }
        refused += 1
        expect(read.text).not.toContain(planted)
        expect(end).toEqual({ state: 'error', text: FILE_WORDS.redacted })
      },
    ),
    { numRuns: 40 },
  )
  expect(refused).toBeGreaterThan(3)
}, 60_000)

const WORD = answerWord('run-1:1:1')
const odd = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 60 }),
  fc.constantFrom(
    ...['$(touch x)', '`id`', `'"\\`, 'a\nb', '../../etc/passwd', '/etc/passwd', '', '.'],
    ...[`${WORD} {"ok":true}`, '\u2028', '${process.exit()}', '__proto__', 'constructor', 'a\0b'],
    ...['x'.repeat(4096), 'y/'.repeat(2048)],
  ),
)
const request: fc.Arbitrary<FileRequest> = fc.oneof(
  fc.record({
    op: fc.constant('read' as const),
    path: odd,
    offset: fc.integer(),
    limit: fc.integer({ min: 1, max: 2000 }),
  }),
  fc.record({ op: fc.constant('search' as const), pattern: odd, path: odd }),
  fc.record({
    op: fc.constant('write' as const),
    path: odd,
    text: odd,
    expect: fc.constantFrom(null, 'a'.repeat(64), WORD),
  }),
  fc.record({ op: fc.constant('stat' as const), path: odd }),
)

test('no request changes the program, and every request gets a framed answer (R3-5b)', async () => {
  const root = folder()
  await fc.assert(
    fc.asyncProperty(request, async (one) => {
      const { code, out, err } = await runProgram(encodeRequest(one, WORD, root))
      expect([code, err.toString()]).toEqual([0, ''])
      expect(decodeAnswer(out, WORD, one.op)).not.toBeNull()
      expect(decodeAnswer(out, answerWord('run-1:1:2'), one.op)).toBeNull()
    }),
    { numRuns: 60 },
  )
  fc.assert(
    fc.property(request, (one) => {
      const { program, stdin } = fileProgram(one, 'run-1:1:1')
      expect(program).toEqual(['/usr/local/bin/node', '--input-type=commonjs', '-e', FILE_SCRIPT])
      // Production always names the sandbox's own folder.
      const head: unknown = JSON.parse(stdin.toString('utf8', 0, stdin.indexOf(0x0a)))
      expect(head).toMatchObject({ root: '/workspace', word: WORD })
    }),
  )
}, 60_000)

test('the program itself gives the lines asked for, and what stands at a path', async () => {
  const root = folder()
  writeFileSync(join(root, 'a'), 'one\ntwo\nthree')
  const ask = async (one: FileRequest) =>
    decodeAnswer((await runProgram(encodeRequest(one, WORD, root))).out, WORD, one.op)
  expect(await ask({ op: 'read', path: 'a', offset: 2, limit: 1 })).toMatchObject({
    ...{ firstLine: 2, lastLine: 2, bytes: 13 },
    content: Buffer.from('two\n'),
  })
  expect(await ask({ op: 'stat', path: 'a' })).toMatchObject({ file: { bytes: 13 } })
  expect(await ask({ op: 'stat', path: 'none/b' })).toMatchObject({ file: null })
})

test('half a request writes nothing', async () => {
  const root = folder()
  const whole = encodeRequest(
    { op: 'write', path: 'a', text: 'long text', expect: null },
    WORD,
    root,
  )
  const { out } = await runProgram(whole.subarray(0, -3))
  expect(decodeAnswer(out, WORD, 'write')).toEqual({ ok: false, code: 'failed' })
  expect(existsSync(join(root, 'a'))).toBe(false)
})

test('a path is inside the workspace or null', () => {
  const steps = fc.array(fc.constantFrom('..', '.', '', 'a', '/workspace')).map((p) => p.join('/'))
  fc.assert(
    fc.property(fc.oneof(odd, steps), (input) => {
      const path = relativePath(input)
      if (path === null) return
      expect(path.startsWith('/') || path.includes('\0')).toBe(false)
      expect(path.split('/')).not.toContain('..')
      expect(relativePath(path)).toBe(path)
      expect(relativePath(`/workspace/${path}`)).toBe(path)
    }),
  )
})

test('a search skips the names the workspace page hides, and only those', async () => {
  const hidden = [
    ...['.env', '.envrc', '.ENV.local', 'a.pem', 'A.KEY', 'b.p12', 'c.pfx', 'auth.json', '.netrc'],
    ...['id_rsa', 'id_ed25519.pub', 'id_ecdsa', 'ID_DSA'],
  ]
  const open = ['env', 'a.pem.txt', 'keys', 'my-id_rsa', 'xauth.json', 'auth.json5', '.netrc2']
  expect([...hidden, ...open].filter((name) => !isBlockedPath(name))).toEqual(open)
  const root = folder()
  for (const name of [...hidden, ...open]) writeFileSync(join(root, name), 'needle')
  const search = { op: 'search', pattern: 'needle', path: '' } as const
  const { out } = await runProgram(encodeRequest(search, WORD, root))
  const answer = decodeAnswer(out, WORD, 'search')
  if (answer === null || !answer.ok || answer.op !== 'search') throw new Error('No answer')
  expect(answer.hits.map((hit) => hit.path).sort()).toEqual([...open].sort())
})
