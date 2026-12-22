import fc from 'fast-check'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import {
  confinedCommand,
  confinementProblem,
  type Confinement,
} from '../../src/runtimes/confine/args.ts'
import { buildChildEnv } from '../../src/runtimes/coding/env.ts'

const NUMBER = { numRuns: 300 }
/** Folder names, among them ones that look like options. */
const name = fc
  .oneof(
    fc.constantFrom('--bind', '--ro-bind', '--', '-x', 'a b', '..x'),
    fc.string({ minLength: 1 }),
  )
  .filter((text) => !/[/\0\r\n]/.test(text) && text !== '.' && text !== '..')
const inside = (top: string) =>
  fc.array(name, { minLength: 1, maxLength: 3 }).map((parts) => `${top}/${parts.join('/')}`)
const argument = fc.oneof(
  fc.constantFrom('--bind', '--share-net', '--', '--setenv', '--args', ''),
  fc.string(),
)
const parentEnv = fc.dictionary(
  fc.constantFrom(
    'PATH',
    'HOME',
    'LANG',
    'LC_ALL',
    'TERM',
    'OPENAI_API_KEY',
    'SCORE_HOME',
    'OTHER',
  ),
  argument,
)
const confinement: fc.Arbitrary<Confinement> = fc
  .record({
    args: fc.array(argument, { maxLength: 5 }),
    programFolders: fc.uniqueArray(inside('/opt/program'), { minLength: 1, maxLength: 2 }),
    workspace: inside('/srv/work'),
    workspaceWritable: fc.boolean(),
    writableFolders: fc.uniqueArray(inside('/srv/login'), { maxLength: 2 }),
    network: fc.boolean(),
    home: inside('/home'),
    env: parentEnv.map((env) => buildChildEnv(env)),
  })
  .map((c) => ({
    ...c,
    program: `${c.programFolders[0]}/run`,
    resolvConf: c.network ? '/run/names/resolv.conf' : null,
  }))
const real = (path: string) => (path === '/etc/resolv.conf' ? '/run/names/resolv.conf' : path)

/** bwrap's own reading of its options: how many values each takes. Anything else is not on the list. */
const TAKES: Record<string, number> = {
  '--unshare-all': 0,
  '--share-net': 0,
  '--die-with-parent': 0,
  '--new-session': 0,
  '--clearenv': 0,
  '--setenv': 2,
  '--ro-bind': 2,
  '--bind': 2,
  '--symlink': 2,
  '--proc': 1,
  '--dev': 1,
  '--tmpfs': 1,
  '--chdir': 1,
}
function options(args: string[]) {
  const list: string[][] = []
  let at = 0
  while (args[at] !== '--') {
    const takes = TAKES[args[at]!]
    if (takes === undefined) throw new Error(`not on the list: ${args[at]}`)
    list.push(args.slice(at, at + takes + 1))
    at += takes + 1
  }
  return { list, rest: args.slice(at + 1) }
}

test('the options are exactly the fixed list, whatever the folders, arguments and variables', () => {
  fc.assert(
    fc.property(confinement, (c) => {
      const { file, args, env } = confinedCommand('/usr/bin/bwrap', c)
      const { list, rest } = options(args)
      const same = (option: string, path: string) => [option, path, path]
      const others = Object.entries(c.env).filter(([key]) => key !== 'PATH' && key !== 'HOME')
      expect(file).toBe('/usr/bin/bwrap')
      expect(env).toEqual({})
      expect(list).toEqual([
        ['--unshare-all'],
        ...(c.network ? [['--share-net']] : []),
        ['--die-with-parent'],
        ['--new-session'],
        ['--clearenv'],
        ['--setenv', 'PATH', c.env.PATH ?? '/usr/bin:/bin'],
        ['--setenv', 'HOME', c.home],
        ...others.map(([key, value]) => ['--setenv', key, value]),
        same('--ro-bind', '/usr'),
        ['--symlink', 'usr/bin', '/bin'],
        ['--symlink', 'usr/lib', '/lib'],
        ['--symlink', 'usr/lib64', '/lib64'],
        same('--ro-bind', '/etc'),
        ['--proc', '/proc'],
        ['--dev', '/dev'],
        ['--tmpfs', '/tmp'],
        ['--tmpfs', '/home'],
        ...(c.network ? [same('--ro-bind', '/run/names/resolv.conf')] : []),
        same(c.workspaceWritable ? '--bind' : '--ro-bind', c.workspace),
        ...c.writableFolders.map((path) => same('--bind', path)),
        ...c.programFolders.map((path) => same('--ro-bind', path)),
        ['--chdir', c.workspace],
      ])
      // Also an argument that looks like an option stays the program's own.
      expect(rest).toEqual([c.program, ...c.args])
    }),
    NUMBER,
  )
})

test('a confinement of ordinary folders is accepted, and refused as soon as a bound folder touches a forbidden one', () => {
  fc.assert(
    fc.property(
      confinement,
      fc.nat(),
      fc.constantFrom('same', 'above', 'below'),
      (c, pick, where) => {
        const nested = (list: readonly string[]) =>
          list.some((a) => list.some((b) => a !== b && b.startsWith(`${a}/`)))
        fc.pre(!nested(c.programFolders))
        expect(confinementProblem(c, ['/srv/secret'], real)).toBeNull()
        const bound = [c.workspace, ...c.writableFolders, ...c.programFolders]
        const folder = bound[pick % bound.length]!
        const forbidden = {
          same: folder,
          above: folder.slice(0, folder.lastIndexOf('/')),
          below: `${folder}/deeper/still`,
        }[where]
        expect(confinementProblem(c, ['/srv/secret', forbidden], real)).not.toBeNull()
        // Also when only its real path touches it.
        const link = (path: string) => (path === '/link' ? forbidden : real(path))
        expect(confinementProblem(c, ['/link'], link)).not.toBeNull()
      },
    ),
    NUMBER,
  )
})

const base: Confinement = {
  program: '/usr/bin/dash',
  args: [],
  programFolders: [],
  workspace: '/srv/work',
  workspaceWritable: true,
  writableFolders: [],
  network: false,
  resolvConf: null,
  home: '/tmp',
  env: {},
}
const wide = ['/', '/home', '/proc', '/dev', '/run', '/tmp', '/sys', homedir(), '/run/user/1000']

test.each([
  ...wide.map((path) => [`the workspace ${path}`, { workspace: path }] as const),
  ...wide.map((path) => [`the writable folder ${path}`, { writableFolders: [path] }] as const),
  ...wide.map((path) => [`the program folder ${path}`, { programFolders: [path] }] as const),
  ['a writable /usr', { writableFolders: ['/usr'] }],
  ['a relative workspace', { workspace: 'work' }],
  ['a workspace behind a link', { workspace: '/srv/link' }],
  ['a workspace that is not there', { workspace: '/srv/gone' }],
  ['a NUL in a path', { workspace: '/srv/a\0b' }],
  ['a line break in a path', { workspace: '/srv/a\nb' }],
  [
    'a writable folder in a read-only workspace',
    { workspaceWritable: false, writableFolders: ['/srv/work/in'] },
  ],
  ['a writable folder around the workspace', { writableFolders: ['/srv'] }],
  ['a program folder around the workspace', { programFolders: ['/srv'] }],
  [
    'a program folder around a writable one',
    { programFolders: ['/opt/a'], writableFolders: ['/opt/a/login'] },
  ],
  ['a program that is not shown', { program: '/opt/other/run' }],
  ['a program behind a link', { program: '/srv/link' }],
  ['a NUL in an argument', { args: ['a\0b'] }],
  ['a relative home', { home: 'x' }],
  ['name servers without the network', { resolvConf: '/run/names/resolv.conf' }],
  ['another file as name servers', { network: true, resolvConf: '/run/docker.sock' }],
  ['a key among the variables', { env: { OPENAI_API_KEY: 'x' } }],
  ['a variable of Score', { env: { SCORE_HOME: '/x' } }],
  ['a variable nobody listed', { env: { OTHER: 'x' } }],
] as [string, Partial<Confinement>][])('refuses %s', (_name, change) => {
  const paths = (path: string) =>
    path === '/srv/link' ? '/srv/work' : path === '/srv/gone' ? null : real(path)
  expect(confinementProblem(base, [], paths)).toBeNull()
  expect(confinementProblem({ ...base, ...change }, [], paths)).toEqual(expect.any(String))
})

test('a program that lives in the folder it may write in is accepted: Codex does', () => {
  const codex = {
    program: '/srv/login/packages/bin/run',
    programFolders: ['/srv/login/packages'],
    writableFolders: ['/srv/login'],
  }
  expect(confinementProblem({ ...base, ...codex }, [], real)).toBeNull()
})

test('nothing outside runtimes/confine/ writes a bwrap line', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const holders = ['apps/server/src', 'scripts'].flatMap((top) =>
    readdirSync(join(root, top), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((path) => readFileSync(path, 'utf8').includes('--ro-bind'))
      .map((path) => relative(root, path)),
  )
  expect(holders).toEqual(['apps/server/src/runtimes/confine/args.ts'])
})
