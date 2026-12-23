import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { GitBranchNameSchema } from '@score/contract'
import { dir } from '../../db-helpers.ts'
import { changeOf, diffText, nameOf, stateOf } from '../../../src/code/git/git-parse.ts'
import { isBranch, isId } from '../../../src/code/git/refs.ts'
import { AUTHOR, gitIn, seen, staged, work } from './helpers.ts'

/** Bytes of a name, as latin1 text: options, line breaks, quotes, magic, and what isn't UTF-8. */
const part = fc.oneof(
  fc.constantFrom('-rf', '--force', '-', '--', ':(top)a', ':!a', '*', '?', '[a]', '~', '@', 'HEAD', ' ', ' a ', '"', "'", '\\', '\\n', '$(id)', '`id`', '# branch.oid x', '1 .M N...', '\n', 'a\nb', '\t', 'a\tb', '\u001b[31m', '\r', '\xff\xfe', '\xc3\xa9', '\xef\xbb\xbfa', '\xe2\x80\xaea', 'R100', '..a', 'a -> b', '{paths}', '{tree}'), // prettier-ignore
  fc
    .uint8Array({ minLength: 1, maxLength: 12 })
    .map((bytes) => Buffer.from(bytes).toString('latin1').replace(/[\0/]/g, 'x')),
)
const name = fc
  .array(part, { minLength: 1, maxLength: 3 })
  .map((parts) => parts.join('/'))
  .filter(
    (one) => !one.split('/').some((step) => ['.', '..'].includes(step) || /^\.git/i.test(step)),
  )
const names = fc
  .uniqueArray(name, { minLength: 1, maxLength: 8 })
  // No name is also a folder of another one.
  .map((all) => all.filter((one) => !all.some((other) => one.startsWith(`${other}/`))))

const raw = (root: string, latin1: string) => Buffer.concat([Buffer.from(`${root}/`), Buffer.from(latin1, 'latin1')]) // prettier-ignore

test('U4-4b: any names at all: each is shown exactly or counted, and acts on that one file', async () => {
  let n = 0
  await fc.assert(
    fc.asyncProperty(names, async (all) => {
      const at = work(path.join(dir, String((n += 1))))
      for (const one of all) {
        const slash = one.lastIndexOf('/')
        if (slash > 0) fs.mkdirSync(raw(at.root, one.slice(0, slash)), { recursive: true })
        fs.writeFileSync(raw(at.root, one), `text of ${one}`)
      }
      const shown = all.filter((one) => nameOf(one) !== null)
      for (const one of shown) expect(Buffer.from(nameOf(one)!).toString('latin1')).toBe(one)
      const state = await at.state()
      const paths = state.changes.map((change) => change.path)
      expect(paths.sort()).toEqual(shown.map((one) => nameOf(one)!).sort())
      expect(state.notShown).toBe(all.length - shown.length)
      if (paths.length === 0) return
      const inIndex = () => gitIn(at.root, ['ls-files', '-z']).split('\0').filter(Boolean).sort()
      const wanted = paths[0]!
      const bytes = Buffer.from(wanted).toString('latin1')
      let next = await at.git.stage(at.folder, seen(state, wanted))
      expect(inIndex()).toEqual(['a.txt', 'b.txt', bytes].sort())
      const diff = await at.git.diff(at.folder, wanted, true)
      expect(diff).toMatchObject({ kind: expect.stringMatching(/^(?:text|binary)$/), path: wanted })
      const { git } = await at.git.commit(
        at.folder,
        { ...staged(next), message: wanted + '.' },
        AUTHOR,
      )
      expect(git.changes).toHaveLength(paths.length - 1)
      next = git
      if (paths[1] === undefined) return
      await at.git.discard(at.folder, seen(next, paths[1]))
      const gone = Buffer.from(paths[1]).toString('latin1')
      for (const one of all) expect(fs.existsSync(raw(at.root, one)), one).toBe(one !== gone)
    }),
    { numRuns: 25 },
  )
}, 120_000)

test('a name goes there and back, byte for byte, or isn’t shown', () => {
  const mark = fc.constantFrom('', '\ufeff')
  fc.assert(
    fc.property(mark, fc.string({ unit: 'binary', minLength: 1, maxLength: 20 }), (first, rest) => {
      const text = first + rest
      expect(nameOf(Buffer.from(text).toString('latin1'))).toBe(text)
    }),
  )
  fc.assert(
    fc.property(fc.uint8Array({ minLength: 1, maxLength: 6 }), (bytes) => {
      const one = nameOf(Buffer.from(bytes).toString('latin1'))
      if (one !== null) expect([...Buffer.from(one)]).toEqual([...bytes])
    }),
  )
})

test('a renamed file with any names', async () => {
  let n = 0
  await fc.assert(
    fc.asyncProperty(
      names.filter((all) => all.length > 1),
      async ([from, to]) => {
        const at = work(path.join(dir, `r${(n += 1)}`), { empty: true })
        for (const one of [from!, to!])
          fs.mkdirSync(raw(at.root, one.includes('/') ? one.slice(0, one.lastIndexOf('/')) : ''), {
            recursive: true,
          })
        fs.writeFileSync(raw(at.root, from!), 'the same text on both sides\n')
        at.run('add', '-Af', '.')
        at.run('commit', '-qm', 'One')
        fs.renameSync(raw(at.root, from!), raw(at.root, to!))
        at.run('add', '-Af', '.')
        const state = await at.state()
        if (nameOf(from!) === null || nameOf(to!) === null) {
          expect(state.notShown).toBe(1)
          return
        }
        expect(state.changes).toMatchObject([
          { path: nameOf(to!), from: nameOf(from!), kind: 'renamed' },
        ])
        await at.git.discard(at.folder, seen(state, nameOf(to!)!))
        expect(fs.existsSync(raw(at.root, from!))).toBe(true)
        expect(fs.existsSync(raw(at.root, to!))).toBe(false)
      },
    ),
    { numRuns: 15 },
  )
}, 120_000)

test('the name of a branch: what `isBranch` takes, Git and the contract take too, and never as an option', () => {
  const piece = fc.constantFrom('a', 'main', '-', '--force', '.', '..', '/', '@', '{', '@{', '~', '^', ':', '?', '*', '[', '\\', ' ', '\u00a0', '\u0007', '\u007f', '.lock', 'HEAD', 'é', '\ud800', '\u202e') // prettier-ignore
  const branch = fc.oneof(
    fc.array(piece, { maxLength: 5 }).map((all) => all.join('')),
    fc.string({ maxLength: 12 }),
  )
  let [taken, refused] = [0, 0]
  fc.assert(
    fc.property(branch, (one) => {
      let git = !one.includes('\0') && one.isWellFormed()
      try {
        if (git) gitIn(dir, ['check-ref-format', `refs/heads/${one}`])
      } catch {
        git = false
      }
      const ours = isBranch(one)
      if (ours) expect([git, GitBranchNameSchema.safeParse(one).success]).toEqual([true, true])
      // Only these does Score refuse beside Git.
      else if (git) expect(/^-|\s/u.test(one) || ['HEAD', '@'].includes(one), one).toBe(true)
      if (ours) taken += 1
      else refused += 1
    }),
    { numRuns: 300 },
  )
  expect(Math.min(taken, refused)).toBeGreaterThan(20)
  expect([isBranch('a'.repeat(200)), isBranch('a'.repeat(201))]).toEqual([true, false])
  expect(['a'.repeat(40), 'A'.repeat(40), 'a'.repeat(41), '-'].map(isId)).toEqual([true, false, false, false]) // prettier-ignore
})

test('whatever a program in the box prints in Git’s place, the state is one of the contract or nothing', async () => {
  const { GitStateSchema } = await import('@score/contract')
  const bytes = fc.oneof(
    fc.string({ unit: 'binary-ascii' }),
    fc.constantFrom('# branch.oid zz', '# branch.ab +9999999999999999 -1', '1 .M N... 1 2 3 4 5 a', '2 RR S... x', 'u', '? ', '1 ZZ x', '\u009b31m\0\0\0\0'), // prettier-ignore
  )
  const row = fc.record({
    ...{ line: bytes, from: fc.option(bytes), binary: fc.boolean() },
    entry: fc.constant(`${'0'.repeat(16)}-${'0'.repeat(16)}`),
  })
  const text = fc.array(bytes).map((all) => all.join('\0'))
  const state = fc.record({
    ...{ heads: fc.array(bytes), ref: fc.option(bytes), rows: fc.array(row), more: fc.nat() },
    ...{ branches: text, log: text, programs: fc.option(text) },
    there: fc.option(fc.record({ remote: bytes, ahead: fc.nat(), behind: fc.nat() })),
    settings: fc.oneof(
      text,
      bytes.map((one) => `remote.x.url\nhttps://a:b@c/${one}\0`),
    ),
  })
  fc.assert(
    fc.property(state, fc.boolean(), (one, hooks) => {
      GitStateSchema.parse(stateOf(one, hooks))
      for (const line of one.rows) changeOf(line)
    }),
    { numRuns: 500 },
  )
  // U4-11b: a count is believed only of the remote that Push and Pull use, here "x" and no other.
  fc.assert(
    fc.property(state, fc.constantFrom('x', 'y', 'origin', ''), fc.nat(), (one, remote, ahead) => {
      const settings = 'remote.x.url\nhttps://git.example/x\0'
      const there = { remote, ahead, behind: 0 }
      const git = stateOf({ ...one, settings, ref: 'refs/heads/main', there }, false)
      expect([git.atRemote, git.ahead]).toEqual(remote === 'x' ? [true, ahead] : [false, 0])
    }),
  )
  fc.assert(
    fc.property(bytes, (one) => {
      expect(diffText(one).replace(/[\n\t]/g, '')).not.toMatch(/\p{Cc}/u)
    }),
  )
})

test('a commit’s text with control codes and 100,000 characters is one short line', async () => {
  const at = work(dir)
  at.run('commit', '-q', '--allow-empty', '-m', `\u001b[31mred\u202e\u0007 ${'x'.repeat(100_000)}`)
  at.run('config', 'remote.up.url', 'ssh://git.example/\u001b]52;c;x\u0007app')
  const { log, remote } = await at.state()
  expect(log[0]!.subject).toMatch(/^red x{496}$/)
  expect(remote).toEqual({ name: 'up', address: 'ssh://git.example/app' })
})
