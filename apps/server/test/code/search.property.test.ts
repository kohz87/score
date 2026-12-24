import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { CodeSearch } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { Workspace } from '../../src/workspace/workspace.ts'
import { code, place, PROJECT, q } from './helpers.ts'

// RT.U4-13: what the search of Code finds and names, against a simple one, and `.gitignore` against Git itself.

const SECRET = 'needle SECRET-TEXT'
const lay = (root: string, files: Record<string, string>) => {
  for (const old of fs.readdirSync(root)) fs.rmSync(path.join(root, old), { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  }
}

// Few letters, so that they meet often; and those where a language's rules for case and words bite.
const SIGNS = [...'aAb_ éÉßİ😀.*(\\-1']
const word = fc.constantFrom(...SIGNS)
const some = (maxLength: number) => fc.array(word, { maxLength }).map((all) => all.join(''))
const lineEnd = fc.constantFrom('\n', '\n', '\r\n', '\r')
const text = fc
  .array(fc.tuple(some(8), lineEnd), { maxLength: 6 })
  .chain((lines) => some(5).map((last) => lines.map(([line, end]) => line + end).join('') + last))
const places = fc.constantFrom(
  ...['a.ts', 'b.md', 'src/a.ts', 'src/deep/c.txt', 'é/ü.txt', 'x.log', 'src/x.log', 'build/a.ts'],
  ...['src/build/a.ts', '.hidden/a', '.gitignored', 'node_modules/a.js', 'src/node_modules/b.js'],
)
const secrets = [
  ...['.env', 'src/.env.local', 'src/x.KEY', 'id_rsa', '.git/config', 'src/deep/auth.json'],
]
const RULES = '*.log\nbuild/\n'
const isLeftOut = (name: string) => /(^|\/)(build|node_modules)\/|\.log$/.test(name)

/** The simple search: sign by sign, over the files that a person can open and Git doesn't ignore. */
function simply(
  files: Record<string, string>,
  words: string,
  matchCase: boolean,
  wholeWord: boolean,
) {
  const same = (a: string, b: string) =>
    matchCase ? a === b : new RegExp(`^${a.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}$`, 'iu').test(b)
  const isWord = (sign: string | undefined) =>
    sign !== undefined && /[\p{Alphabetic}\p{Number}_]/u.test(sign)
  const wanted = [...words]
  const found: string[] = []
  for (const [name, content] of Object.entries(files)) {
    if (isLeftOut(name)) continue
    content.split(/\r\n?|\n/).forEach((line, index) => {
      const signs = [...line]
      for (let at = 0; at + wanted.length <= signs.length;) {
        const end = at + wanted.length
        const inWord =
          (isWord(signs[at - 1]) && isWord(signs[at])) ||
          (isWord(signs[end]) && isWord(signs[end - 1]))
        const hit = wanted.every((sign, n) => same(sign, signs[at + n]!)) && !(wholeWord && inWord)
        if (hit) {
          const column = signs.slice(0, at).join('').length + 1
          found.push(`${name}:${index + 1}:${column}:${signs.slice(at, end).join('')}`)
        }
        at += hit ? wanted.length : 1
      }
    })
  }
  return found.sort()
}

test('U4-13a: the search finds what a simple one finds, and neither it nor the list names anything outside, secret or ignored', async () => {
  const at = place()
  fs.writeFileSync(path.join(at.outside, 'file.txt'), SECRET)
  let hits = 0
  await fc.assert(
    fc.asyncProperty(
      fc.dictionary(places, text, { maxKeys: 8, noNullPrototype: true }),
      fc.array(word, { minLength: 1, maxLength: 3 }).map((all) => all.join('')),
      fc.boolean(),
      fc.boolean(),
      async (files, words, matchCase, wholeWord) => {
        const all: Record<string, string> = { ...files, '.gitignore': RULES }
        lay(at.site, all)
        for (const name of secrets) {
          fs.mkdirSync(path.dirname(path.join(at.site, name)), { recursive: true })
          fs.writeFileSync(path.join(at.site, name), SECRET + words)
        }
        fs.symlinkSync(at.outside, path.join(at.site, 'out'))
        fs.symlinkSync(path.join(at.outside, 'file.txt'), path.join(at.site, 'out.txt'))
        fs.symlinkSync('a.ts', path.join(at.site, 'in.txt'))
        fs.writeFileSync(path.join(at.site, 'bytes'), Buffer.from(`${words}\0`))
        fs.writeFileSync(path.join(at.site, 'large'), words.padEnd(1024 * 1024 + 1))
        const flags = `${matchCase ? '&case=1' : ''}${wholeWord ? '&word=1' : ''}`
        const answer = await at.send('GET', `${code(PROJECT)}/search?text=${q(words)}${flags}`)
        expect(answer.statusCode).toBe(200)
        expect(answer.body).not.toContain('SECRET')
        const found = answer.json() as CodeSearch
        expect(found.cut).toBeNull()
        const got = found.files.flatMap(({ path: name, hits }) =>
          hits.map(({ line, column, match }) => `${name}:${line}:${column}:${match}`),
        )
        hits += got.length
        expect(got.sort()).toEqual(simply(all, words, matchCase, wholeWord))
        for (const { path: name, hits } of found.files)
          for (const { line, before, match, after } of hits)
            expect(all[name]!.split(/\r\n?|\n/)[line - 1]).toContain(before + match + after)

        const names = await at.send('GET', `${code(PROJECT)}/files`)
        const open = Object.keys(all).filter((name) => !isLeftOut(name))
        expect(names.json().files.sort()).toEqual([...open, 'bytes', 'large'].sort())
      },
    ),
    { numRuns: 250 },
  )
  expect(hits).toBeGreaterThan(100)
}, 60_000)

const glob = fc
  .array(
    fc.constantFrom(
      ...['a', 'b', 'ab', 'é', '*', '**', '?', '/', '/', '**/', '/**', '!', '#', ' ', '.', '\\'],
      ...['\\a', '\\*', '\\ ', '[ab]', '[!a]', '[a-b]', '[[:alpha:]]', '[^b]', '[a', '[]a]'],
    ),
    { minLength: 1, maxLength: 5 },
  )
  .map((all) => all.join(''))
  // A slash in brackets or after a backslash: ignore-rules.ts says that it isn't covered.
  .filter((one) => !/\[[^\]]*\/|\\\//.test(one))
const inTree = fc
  .array(fc.constantFrom('a', 'b', 'ab', 'aab', 'é', '.a', '*', '#a', '!a', 'a '), {
    ...{ minLength: 1, maxLength: 4 },
  })
  .map((all) => all.join('/'))

test('U4-13b: a file is left out by .gitignore exactly when Git leaves it out', async () => {
  const at = place()
  const root = at.site
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { env }).toString()
  git('init', '-q')
  const seen = { some: 0, none: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(inTree, { minLength: 1, maxLength: 10 }),
      fc.array(glob, { minLength: 1, maxLength: 4 }),
      fc.option(fc.array(glob, { minLength: 1, maxLength: 3 })),
      fc.constantFrom('\n', '\r\n'),
      async (paths, top, inner, end) => {
        for (const old of fs.readdirSync(root))
          if (old !== '.git') fs.rmSync(path.join(root, old), { recursive: true })
        let made = 0
        for (const name of paths)
          try {
            fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
            fs.writeFileSync(path.join(root, name), '', { flag: 'wx' })
            made += 1
          } catch {
            // A file where another path wants a folder.
          }
        fs.writeFileSync(path.join(root, '.gitignore'), top.join(end) + end)
        if (inner && fs.statSync(path.join(root, 'a'), { throwIfNoEntry: false })?.isDirectory())
          fs.writeFileSync(path.join(root, 'a/.gitignore'), inner.join(end))
        const listed = git('ls-files', '-z', '--others', '--exclude-standard')
          .split('\0')
          .filter((name) => name !== '')
        const workspace = await Workspace.open(root, { home: at.home, forbidden: [] })
        const { files } = await workspace.search.names(new AbortController().signal)
        seen[listed.length < made ? 'some' : 'none'] += 1
        expect(files.sort()).toEqual(listed.sort())
      },
    ),
    { numRuns: 400 },
  )
  expect(seen.some).toBeGreaterThan(50)
  expect(seen.none).toBeGreaterThan(20)
}, 120_000)
