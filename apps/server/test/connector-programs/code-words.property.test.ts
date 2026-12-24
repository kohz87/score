import fc from 'fast-check'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { variableProblem } from '../../src/connector-programs/code-words.ts'
import { meaningOf } from '../../src/connector-programs/words.ts'

// NEW R3-11h: no word of a command makes an interpreter load code from a folder an agent can change. Node and Python themselves
// say whether one did: each made-up file there leaves its name behind when it runs.

const RAN = 'RAN FROM THE AGENT’S FOLDER'
let top: string
let copy: string
let work: string
beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'score-words-')))
  copy = join(top, 'copy')
  work = join(top, 'work')
  const put = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  for (const name of ['server.mjs', 'server.cjs', 'dev/index.js']) {
    put(join(copy, name), '')
    put(join(work, name), `process.stdout.write(${JSON.stringify(RAN)})`)
  }
  put(join(copy, 'server.py'), '')
  put(join(work, 'server.py'), `print(${JSON.stringify(RAN)})`)
  put(join(work, '__main__.py'), `print(${JSON.stringify(RAN)})`)
})
afterAll(() => rmSync(top, { recursive: true, force: true }))

/** Every way of writing where it is that we know. */
const waysTo = (file: string) => {
  const path = join(work, file)
  const from = relative(copy, path)
  return [
    ...[path, from, `./${from}`, `dev/../${from}`, path.replace('/work/', '//work/./')],
    ...[path.replace('/work/', '/work/../work/'), `file://${path}`, `file:${path}`],
    ...[`file://${path.replace('work', '%77ork')}`, from.replaceAll('..', '%2e%2e'), dirname(path)],
    ...[`/usr/..${path}`, `/proc/self/cwd/${from}`, `/proc/self/root${path}`],
    ...[from.replaceAll('/', '\\'), `FILE://${path}`],
  ]
}
const nodeWay = fc.constantFrom('server.mjs', 'server.cjs', 'dev/index.js').chain((file) => fc.nat(15).map((n) => waysTo(file)[n]!)) // prettier-ignore
const pyWay = fc.nat(15).map((n) => waysTo('server.py')[n]!)
const glue = (options: readonly string[], way: fc.Arbitrary<string>) =>
  fc.tuple(fc.constantFrom(...options), way, fc.constantFrom(' ', '=', '')).map(([option, path, by]) => (by === ' ' ? [option, path] : [`${option}${by}${path}`])) // prettier-ignore
const words = (...some: fc.Arbitrary<string[]>[]) =>
  fc.array(fc.oneof(...some), { maxLength: 4 }).map((all) => all.flat())

const nodeArgs = words(
  fc.constant(['server.mjs']),
  nodeWay.map((way) => [way]),
  glue(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--title', '--run', '-C', '--conditions', '--allow-fs-read', '--watch-path'], nodeWay), // prettier-ignore
  fc.constantFrom(['server.mjs'], ['./server.cjs'], ['--'], ['inspect'], ['--no-warnings'], ['--title=x'], ['--title'], ['-C'], ['--enable_source_maps'], ['-r'], ['--import'], ['-e'], ['--permission']), // prettier-ignore
)
const pyArgs = words(
  fc.constant(['server.py']),
  pyWay.map((way) => [way]),
  glue(['-m', '-W', '-X', '-Bm', '-c', '-X pycache_prefix'], pyWay),
  fc.constantFrom(['server.py'], ['-B'], ['-uB'], ['-W', 'ignore'], ['-X', 'dev'], ['-X'], ['-W'], ['-E'], ['--'], ['-m', 'json'], ['-m'], ['-I']), // prettier-ignore
)

const says = (file: string, args: string[]) =>
  spawnSync(file, args, { cwd: copy, input: '', encoding: 'utf8', timeout: 20_000, env: {} }).stdout

test.each([
  ['node', process.execPath, nodeArgs],
  ['python3', '/usr/bin/python3', pyArgs],
])(
  '%s, asked itself: whatever Score takes loads nothing from there',
  (command, file, args) => {
    let taken = 0
    let real = 0
    fc.assert(
      fc.property(args, (all) => {
        if (meaningOf(command, all, true).kind === 'no') {
          // Now and then, that what is refused is worth refusing.
          if (real < 5 && says(file, all).includes(RAN)) real += 1
          return
        }
        taken += 1
        expect(says(file, all)).not.toContain(RAN)
      }),
      { numRuns: 1000 },
    )
    expect(taken).toBeGreaterThan(15)
    expect(real).toBe(5)
  },
  120_000,
)

test('any way of naming a file elsewhere is refused with what to do, for each kind of program', () => {
  const by = fc.constantFrom<[string, (way: string) => string[]]>(
    ['node', (way) => [way]],
    ['node', (way) => [`--import=${way}`, 'server.mjs']],
    ['node', (way) => ['-r', way, 'server.mjs']],
    ['node', (way) => ['--no-warnings', '--', way]],
    ['/usr/bin/node', (way) => [way]],
    ['python3', (way) => ['-uB', way]],
    ['/usr/bin/python3.14', (way) => [way]],
    ['perl', (way) => ['-w', way]],
    ['/usr/bin/java', (way) => ['-jar', way]],
    ['/usr/bin/java', (way) => [`-Dx=${way}`, 'Main']],
  )
  fc.assert(
    fc.property(by, nodeWay, fc.boolean(), ([command, args], way, copied) => {
      const means = meaningOf(command, args(way), copied)
      expect(means).toMatchObject({
        kind: 'no',
        why: expect.stringContaining('Folder with the program') as string,
      })
    }),
  )
})

test.each([
  ['node', ['server.mjs', '/home/x/notes'], true],
  ['node', ['--max-old-space-size=200', '-C', 'dev', './dist/server.js', '--root', '../x'], true],
  ['python3', ['-u', '-m', 'notes.server', '/home/x/notes'], true],
  ['python3', ['-m', 'notes'], false],
  ['python3', ['/usr/share/notes/server.py'], false],
  ['npx', ['notes@1.2.3', '/home/x/notes'], false],
  ['/usr/bin/notes-server', ['--db', '/home/x/notes/all.db'], false],
])('%s %j is taken: a folder or a file of data may be named', (command, args, copied) => {
  expect(meaningOf(command, args, copied).kind).not.toBe('no')
})

test.each([
  ['node', [], true],
  ['node', ['server.mjs'], false],
  ['python3', ['-c', 'x'], true],
  ['python3', ['-E', 'server.py'], true],
  ['env', ['node', '/home/x/s.mjs'], false],
  ['/usr/bin/timeout', ['9', 'node', '/home/x/s.mjs'], false],
  ['npx', ['tsx@4.0.0', '/home/x/work/server.ts'], false],
  ['uvx', ['mcp==1.0.0', 'run', '--file=/home/x/work/server.py'], false],
  ['node', ['server.mjs', '--config', '/home/x/work/config.js'], true],
  ['./bin/python3', ['/home/x/work/server.py'], true],
])('%s %j is refused', (command, args, copied) => {
  expect(meaningOf(command, args, copied).kind).toBe('no')
})

test('a variable can’t bring code along either', () => {
  for (const name of ['LD_PRELOAD', 'NODE_PATH', 'PYTHONPYCACHEPREFIX', 'PERL5LIB', 'PATH', 'PYTHONNOUSERSITE'])
    expect(variableProblem(name, 'x')).toMatch(/\.$/)
  expect(variableProblem('NODE_OPTIONS', '--max-old-space-size=200 --no-warnings')).toBeNull()
  expect(variableProblem('API_TOKEN', '/home/x/a.mjs')).toBeNull()
  fc.assert(
    fc.property(nodeWay, fc.constantFrom('-r ', '--import=', '--require ', ''), (way, option) => {
      const why = variableProblem('NODE_OPTIONS', `${option}${way}`)
      expect(why).not.toBeNull()
      expect(why).not.toContain(way)
    }),
  )
}) // prettier-ignore
