import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

// What only holds because nobody writes something else.

const src = path.join(import.meta.dirname, '../../../src')
const texts = fs
  .readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => ({
    name: name.split(path.sep).join('/'),
    text: fs.readFileSync(path.join(src, name), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, ''),
  }))
const naming = (pattern: RegExp) =>
  texts.flatMap(({ name, text }) => (pattern.test(text) ? [name] : [])).sort()

test('U4-5d: one file of Code starts Git on this computer, once, and never on a folder of agents', () => {
  const code = texts.filter(({ name }) => /^(?:code\/|http\/code-)/.test(name))
  const starting = code.filter(({ text }) => /from 'node:child_process'/.test(text))
  expect(starting.map(({ name }) => name)).toEqual(['code/remote/remote-git.ts'])
  const { text } = starting[0]!
  expect(text.match(/\bspawn\(/g)).toHaveLength(1)
  expect(text).toMatch(/spawn\('git', \[`--git-dir=\$\{copy\}`, \.\.\.ALWAYS, \.\.\.args\], \{/)
  expect(text).toMatch(/shell: false/)
  expect(text).not.toMatch(/process\.env/)
  // Who uses it only knows the clean copy: no folder's path goes there.
  expect(naming(/remote-git\.ts'/)).toEqual([
    ...['code/remote/clean-copy.ts', 'code/remote/how-it-ended.ts', 'code/remote/push-pull.ts'],
    // Makes it, with Score's home, and hands it to push and pull alone.
    'start-server-code.ts',
  ])
  const join = texts.find(({ name }) => name === 'start-server-code.ts')!.text
  expect(join.match(/createRemoteGit\(/g)).toHaveLength(1)
  expect(join).toMatch(
    /git: createRemoteGit\(\{ home, clock, person: personOf\(process\.env\) \}\)/,
  )
  const copy = texts.find(({ name }) => name === 'code/remote/clean-copy.ts')!.text
  expect(copy).not.toMatch(/\broot\b|GitFolder/)
  for (const [call] of copy.matchAll(/git\.(?:local|network)\(\s*[^,]*/g))
    expect(call).toMatch(/\(\s*copy$/)
  const flow = texts.find(({ name }) => name === 'code/remote/push-pull.ts')!.text
  expect(flow).not.toMatch(/git\.(?:local|network)\(/)
})

test('a remote on this disk, and other protocols, are for tests only: the server can’t switch them on', () => {
  expect(naming(/protocolsOfTests/)).toEqual(['code/remote/remote-git.ts'])
  expect(naming(/addressesOfTests/)).toEqual(['code/remote/push-pull.ts'])
  expect(naming(/OfTests/)).toEqual(['code/remote/push-pull.ts', 'code/remote/remote-git.ts'])
  // Read in one place each, and set nowhere.
  const text = (name: string) => texts.find((one) => one.name === name)!.text
  expect(text('code/remote/remote-git.ts').match(/protocolsOfTests/g)).toHaveLength(3)
  expect(text('code/remote/push-pull.ts').match(/addressesOfTests/g)).toHaveLength(2)
  expect(text('code/remote/remote-git.ts')).toMatch(/protocolsOfTests \?\? 'https:ssh'/)
  expect(text('code/remote/push-pull.ts')).toMatch(/deps\.addressesOfTests \?\? checkAddress/)
})

test('no push of Code has a word of force, and it names an id', () => {
  const git = texts.filter(({ name }) => name.startsWith('code/remote/'))
  for (const { name, text } of git)
    expect(text, name).not.toMatch(
      /--force|--mirror|--delete|--prune['"]|--tags|['"`]-f['"`]|\+refs|['"`]\+\$/,
    )
  expect(naming(/['"`]push['"`], ['"`]--/)).toEqual(['code/remote/clean-copy.ts'])
  const copy = texts.find(({ name }) => name === 'code/remote/clean-copy.ts')!.text
  expect(copy).toMatch(/'--', address, `\$\{id\}:refs\/heads\/\$\{branch\}`\]/)
})
