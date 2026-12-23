import fc from 'fast-check'
import { expect, test } from 'vitest'
import { agentFolder, keptFolders, mountPoints } from '../../src/runtimes/confine/antigravity.ts'
import {
  boundPaths,
  confinedCommand,
  confinementProblem,
  type Confinement,
} from '../../src/runtimes/confine/args.ts'

// RT.CC-4: the one kind of confinement in which a program sees something of the person's home. All folders are made up.

const NUMBER = { numRuns: 300 }
const HOME = '/home/person'
const OWN = `${HOME}/.gemini`
const SCORE = '/home/person/.data-of-score'
const SIX = ['brain', 'conversations', 'log', 'presence', 'implicit', 'crashes']

const name = fc
  .oneof(fc.constantFrom('--bind', '--', '-x', 'a b', '..x', 'gemini'), fc.string({ minLength: 1 }))
  .filter((text) => !/[/\0\r\n]/.test(text) && text !== '.' && text !== '..')
const agentId = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,20}$/)
const confinement: fc.Arbitrary<Confinement> = fc
  .record({
    args: fc.array(fc.string(), { maxLength: 4 }),
    folder: fc.array(name, { minLength: 1, maxLength: 3 }),
    top: fc.constantFrom('/srv/work', `${HOME}/projects`),
    workspaceWritable: fc.boolean(),
    id: agentId,
  })
  .map(({ folder, top, id, ...c }) => ({
    ...c,
    workspace: `${top}/${folder.join('/')}`,
    program: `${HOME}/.local/bin/agy`,
    programFolders: [`${HOME}/.local/bin/agy`],
    network: true,
    resolvConf: '/run/names/resolv.conf',
    home: HOME,
    env: {},
    antigravity: { scoreHome: SCORE, agentId: id },
  }))
const real = (path: string) => (path === '/etc/resolv.conf' ? '/run/names/resolv.conf' : path)

/** Where the inside can write to this computer: [the folder there, the place inside]. */
const writable = (args: readonly string[], opened: readonly string[] | null) =>
  args.flatMap((arg, at) =>
    arg === '--bind'
      ? [[args[at + 1]!, args[at + 2]!]]
      : arg === '--bind-fd'
        ? [[opened![Number(args[at + 1]) - 4]!, args[at + 2]!]]
        : [],
  )

test('for any workspace and agent, nothing but the workspace (at its level) and that agent’s six folders is writable', () => {
  fc.assert(
    fc.property(confinement, fc.boolean(), (c, handles) => {
      // The program's own arguments stand behind `--` and are no options.
      const { args } = confinedCommand('/usr/bin/bwrap', c, handles ? { folders: 4 } : undefined)
      const options = args.slice(0, args.length - c.args.length - 2)
      expect(args[options.length]).toBe('--')
      const id = c.antigravity!.agentId
      expect(writable(options, handles ? boundPaths(c) : null)).toEqual([
        ...(c.workspaceWritable ? [[c.workspace, c.workspace]] : []),
        ...SIX.map((six) => [
          `${SCORE}/coding/${id}/gemini/${six}`,
          `${OWN}/antigravity-cli/${six}`,
        ]),
      ])
    }),
    NUMBER,
  )
})

test('the kind adds exactly its own lines, after everything else and before the start', () => {
  fc.assert(
    fc.property(confinement, (c) => {
      const { antigravity, ...plain } = c
      const { args } = confinedCommand('/usr/bin/bwrap', c)
      const without = confinedCommand('/usr/bin/bwrap', plain).args
      const at = without.lastIndexOf('--chdir', without.length - c.args.length - 2)
      const folders = keptFolders(antigravity!, HOME)
      expect(args).toEqual([
        ...without.slice(0, at),
        ...['--ro-bind', OWN, OWN],
        ...folders.flatMap(({ path, place }) => ['--bind', path, place]),
        ...without.slice(at),
      ])
    }),
    NUMBER,
  )
})

test('no two agents share a folder', () => {
  fc.assert(
    fc.property(agentId, agentId, (one, other) => {
      fc.pre(one !== other)
      const paths = (id: string) =>
        keptFolders({ scoreHome: SCORE, agentId: id }, HOME).map(({ path }) => path)
      const top = agentFolder(SCORE, other)
      for (const path of paths(one)) expect(`${path}/`.startsWith(`${top}/`)).toBe(false)
    }),
    NUMBER,
  )
})

test('an ID that is no plain name never becomes a folder', () => {
  fc.assert(
    fc.property(fc.oneof(fc.constantFrom('', '.', '..', '../x', 'a/b', 'A'), fc.string()), (id) => {
      fc.pre(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))
      expect(() => agentFolder(SCORE, id)).toThrow()
    }),
    NUMBER,
  )
})

const walls = [SCORE, OWN, '/srv/secret']
type Paths = (path: string) => string | null
const problem = (change: Partial<Confinement>, paths: Paths = real, forbidden = walls) =>
  confinementProblem({ ...base, ...change }, forbidden, paths)
const base: Confinement = {
  program: `${HOME}/.local/bin/agy`,
  args: [],
  programFolders: [`${HOME}/.local/bin/agy`],
  workspace: '/srv/work',
  workspaceWritable: true,
  network: true,
  resolvConf: '/run/names/resolv.conf',
  home: HOME,
  env: {},
  antigravity: { scoreHome: SCORE, agentId: 'coder' },
}

test('ordinary folders are accepted, though the person’s own folder is one that programs must not see', () => {
  fc.assert(
    fc.property(confinement, (c) => {
      expect(confinementProblem(c, walls, real)).toBeNull()
      // For no other kind is there such an exception.
      const { antigravity, ...plain } = c
      expect(antigravity).toBeDefined()
      for (const workspace of [OWN, `${OWN}/antigravity-cli`, HOME])
        expect(confinementProblem({ ...plain, workspace }, walls, real)).not.toBeNull()
    }),
    NUMBER,
  )
})

test('a missing or linked place of the program’s own is refused, with what to do', () => {
  for (const place of [OWN, ...mountPoints(HOME)]) {
    expect(problem({}, (path) => (path === place ? null : real(path)))).toBe(
      `Antigravity hasn’t made all of its own folders yet (${place} is missing). Start agy once in a terminal, then send the message again.`,
    )
    expect(problem({}, (path) => (path === place ? '/srv/other' : real(path)))).toMatch(
      /is reached through a link, so Score can’t lock Antigravity in/,
    )
  }
  for (const { path: kept } of keptFolders(base.antigravity!, HOME))
    for (const answer of [null, '/srv/other'])
      expect(problem({}, (path) => (path === kept ? answer : real(path)))).toMatch(
        /doesn’t exist, or is reached through a link/,
      )
})

test('a workspace or program that holds or lies in the sign-in’s folder or Score’s own is refused, whatever the walls', () => {
  for (const wall of [OWN, SCORE])
    for (const path of [wall, `${wall}/deeper`, HOME])
      for (const forbidden of [[], walls]) {
        expect(problem({ workspace: path }, real, forbidden), path).not.toBeNull()
        const program = { programFolders: [path], program: `${path}/agy` }
        expect(problem(program, real, forbidden), path).not.toBeNull()
      }
  // The exception is for that one folder: another wall around or inside it holds.
  for (const wall of [HOME, `${OWN}/antigravity-cli`])
    expect(problem({}, real, [...walls, wall])).toMatch(/must not see/)
  expect(problem({ antigravity: { scoreHome: SCORE, agentId: '../x' } })).toMatch(/ID/)
})
