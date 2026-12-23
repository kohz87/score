import fc from 'fast-check'
import { expect, test } from 'vitest'
import { filesOf, KEYS_MAX } from '../../../src/code/remote/new-commits.ts'
import { keysInFile, linesWithKeys } from '../../../src/code/remote/find-keys.ts'
import { redactKeys } from '../../../src/redact-keys.ts'
import { MADE_UP } from './made-up-keys.ts'
import { gitIn } from '../git/helpers.ts'
import { allow, cardOf, press, serve, world } from './helpers.ts'

test('a key is found on its line, wherever it stands; a text without one gives nothing', () => {
  const line = fc.stringMatching(/^[a-z =:"{}]{0,40}$/)
  fc.assert(
    fc.property(
      fc.array(line, { maxLength: 20 }),
      fc.array(line, { maxLength: 20 }),
      fc.constantFrom(...MADE_UP.oneLine),
      line,
      (before, after, key, start) => {
        expect(linesWithKeys([...before, ...after].join('\n'))).toEqual([])
        const text = [...before, `${start}${key}`, ...after].join('\n')
        expect(linesWithKeys(text)).toEqual([before.length + 1])
        const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
        expect(keysInFile(wide)).toEqual([before.length + 1])
        expect(keysInFile(Buffer.from(`\0${text}`))).toEqual([null])
      },
    ),
    { numRuns: 200 },
  )
  const pem = MADE_UP.pem.join('\n')
  expect(linesWithKeys(`a\nb\n${pem}\nc`)).toEqual([3])
  // Only the end of a key file.
  expect(linesWithKeys(`${MADE_UP.pem.slice(1).join('\n')}\nc`)).toEqual([1])
  expect(linesWithKeys(`${pem}\n${MADE_UP.oneLine[0]}`)).toEqual([1, 6])
})

test('the search by halves finds the lines that a look at each line finds, the first ones when there are many', () => {
  const alone = (line: string) => /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY/.test(line) || linesWithKeys(line).length > 0 // prettier-ignore
  const pem = MADE_UP.pem
  const line = fc.oneof(
    fc.stringMatching(/^[a-z =:"{}]{0,20}$/),
    fc.constantFrom(...MADE_UP.oneLine, ...pem, 'x'.repeat(50), ''),
  )
  let several = 0
  fc.assert(
    fc.property(
      fc.array(line, { maxLength: 40 }),
      fc.integer({ min: 1, max: 5 }),
      (lines, most) => {
        // The mere mention of a key's first line is none.
        if (redactKeys(lines.join('\n')) === lines.join('\n')) return
        const wanted = lines.flatMap((one, n) => (alone(one) ? [n + 1] : []))
        if (wanted.length === 0) return
        if (wanted.length > most) several += 1
        expect(linesWithKeys(lines.join('\n'))).toEqual(wanted)
        expect(linesWithKeys(lines.join('\n'), most)).toEqual(wanted.slice(0, most))
      },
    ),
    { numRuns: 500 },
  )
  expect(several).toBeGreaterThan(20)
})

test('the card names file and line, a secret name, a message and large files, and never the text found', async () => {
  const at = world()
  const server = serve(at)
  const key = MADE_UP.oneLine[0]!
  at.commit('src/settings.ts', `a\nconst key = "${key}"\n`)
  at.commit('.env', 'MODE=x\n')
  at.commit('big.bin', 'version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 9\n')
  at.commit('src/settings.ts', 'a\n', `Take ${key} out`)
  at.run('commit', '-q', '--allow-empty', '-m', 'Words', '-m', `it was ${key}`)
  const card = cardOf(await press(server, 'push', at))
  // The key was taken out again, but its commit goes to the remote all the same.
  const where = card.keys.map(({ path, line }) => `${path.replace(/[0-9a-f]{10}$/, '…')}: ${line}`)
  expect(where.sort()).toEqual([
    ...['.env: null', 'Message of commit …: 1', 'Message of commit …: 3', 'src/settings.ts: 2'],
  ])
  expect(card).toMatchObject({ files: 4, searchedAll: true, largeFiles: true })
  expect(JSON.stringify(card)).not.toContain(key)
})

test('too large to search, or too many finds: the card says that not all of it was searched', async () => {
  const at = world()
  const server = serve(at)
  at.commit('large.txt', Buffer.alloc(9 * 1024 * 1024, 'a'))
  expect(cardOf(await press(server, 'push', at))).toMatchObject({ searchedAll: false, keys: [] })
  at.run('reset', '-q', '--hard', 'HEAD~1')
  at.commit('many.txt', `${MADE_UP.oneLine[0]}\n`.repeat(KEYS_MAX + 1))
  const card = cardOf(await press(server, 'push', at))
  expect([card.searchedAll, card.keys.length]).toEqual([false, KEYS_MAX])
})

test('a merge counts what is its own; every file of the commits is searched', async () => {
  const at = world()
  const server = serve(at)
  at.run('checkout', '-q', '-b', 'side')
  at.commit('side.txt', 'side\n')
  at.run('checkout', '-q', 'main')
  at.commit('main.txt', 'main\n')
  at.run('merge', '-q', '--no-commit', 'side')
  // In neither of its parents.
  at.put('merge.txt', `${MADE_UP.oneLine[1]}\n`)
  at.run('add', '.')
  at.run('commit', '-qm', 'Merge')
  const card = cardOf(await press(server, 'push', at))
  expect(card.commits[0]!.subject).toBe('Merge')
  expect(card).toMatchObject({ files: 4, keys: [{ path: 'merge.txt', line: 1 }] })
  expect(filesOf('nonsense\0x\0')).toBeNull()
})

test('names with line breaks, quotes, a leading dash and other bytes are counted and shown as text', async () => {
  const at = world()
  const server = serve(at)
  const key = MADE_UP.oneLine[0]!
  for (const name of [
    '-rf',
    'two\nlines',
    'quo"te',
    'tab\tname',
    '\u202egnp.txt',
    ':(glob)*',
    'x'.repeat(250),
  ])
    at.commit(`d/${name}`, `${key} ${name}\n`, 'x')
  const card = cardOf(await press(server, 'push', at))
  expect(card.files).toBe(8)
  expect(card.keys.length).toBeGreaterThanOrEqual(7)
  const paths = card.keys.map(({ path }) => path)
  expect(paths).toEqual(
    expect.arrayContaining(['d/-rf', 'd/two\\u{a}lines', 'd/quo"te', 'd/\\u{202e}gnp.txt']),
  )
  for (const path of paths) expect(path).toMatch(/^[^\p{Cc}\u202e]{1,200}$/u)
})

test('more commits than a card can name: pull first, and after that only the new ones are asked about', async () => {
  const at = world()
  const server = serve(at)
  const tree = at.run('rev-parse', 'HEAD^{tree}').trim()
  const lines = Array.from({ length: 1005 }, (_, n) =>
    [
      'commit refs/heads/main',
      'committer b <b@example.com> 1700000000 +0000',
      `data ${`n${n}`.length}`,
      `n${n}`,
      n === 0 ? `from ${at.head()}\n` : '',
    ].join('\n'),
  )
  gitIn(at.at.own, ['fast-import', '--quiet', '--force'], lines.join('\n'))
  expect(at.run('rev-parse', 'HEAD^{tree}').trim()).toBe(tree)
  await expect(press(server, 'push', at)).rejects.toThrow(
    'There are more than 1,000 commits that Score hasn’t seen at this address yet. Push the first time from your own terminal, then press Pull here once: after that Code can push too.',
  )
  at.run('push', '-q', at.bare, 'main')
  expect((await allow(server, await press(server, 'pull', at))).text).toBe(
    'There was nothing new to pull.',
  )
  const id = at.commit('new.txt', 'x\n')
  const card = cardOf(await press(server, 'push', at))
  expect(card.commits.map((one) => one.id)).toEqual([id])
}, 60_000)
