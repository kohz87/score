import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { above, ABOVE_MAX, besideCopy, placeAbove } from '../../../src/code/copies/above.ts'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import type { LeftOut } from '../../../src/code/copies/left-out.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { NO_ROWS } from '../git/helpers.ts'
import { CHAT, copies, inCopy } from './helpers.ts'

// Decision 242: instructions from the folders above a project come along beside its copy, and never into its Git.

vi.setConfig({ testTimeout: 120_000 })

/** The project lies two folders below what it shares with its copies: `team/group/own`. */
function placed() {
  const all = copies()
  const { at, policy, base } = all
  const top = path.join(path.dirname(at.at.own), 'team')
  const up = path.join(top, 'group')
  const own = path.join(up, 'own')
  fs.mkdirSync(up, { recursive: true })
  fs.renameSync(at.at.own, own)
  at.at.team.set('builder', { cwd: own, engine: 'score', asked: 0 })
  at.at.db.sqlite.prepare('UPDATE coding_agents SET workspace = ?').run(own)
  const git = createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }) // prettier-ignore
  const place = createGoalPlace({
    copies: all.copies,
    store: all.store,
    git,
    spawn: makeCheckSpawner(policy),
    refused: () => null,
  })
  return { ...all, base, place, own, up, top }
}
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
/** What a program that looks in each folder upwards finds, nearest first. */
function upwards(from: string, name: string): string[] {
  const found: string[] = []
  for (let at = path.dirname(from); at !== path.dirname(at); at = path.dirname(at))
    if (fs.existsSync(path.join(at, name))) found.push(fs.readFileSync(path.join(at, name), 'utf8'))
  return found
}
test('ticked instructions from above lie as far above the copy, for this copy only, and no commit has them', async () => {
  const { place, up, top, base, copies: all } = placed()
  put(path.join(top, 'CLAUDE.md'), 'Above says PEAR')
  put(path.join(up, 'AGENTS.md'), 'Above says FIG')
  put(path.join(up, '.claude/rules/deep/one.md'), 'Rule')
  put(path.join(up, '.claude/rules/key.txt'), 'no instructions')
  put(path.join(up, '.claude/settings.json'), '{}')
  put(path.join(up, '.env'), 'KEY=1')
  fs.symlinkSync('/etc/hostname', path.join(up, '.claude/rules/link.md'))

  const look = await place.look(CHAT)
  const names = [path.join(up, 'AGENTS.md'), path.join(top, 'CLAUDE.md'), path.join(up, '.claude/rules/deep/one.md')] // prettier-ignore
  expect(look.leftOut.filter(path.isAbsolute).toSorted()).toEqual(names.toSorted())
  expect(look.notes.join(' ')).toContain(`don’t come along: ${up}/.claude/settings.json.`)

  const wanted = [...names.slice(1), path.join(up, '.claude/settings.json'), path.join(up, '.env')]
  const made = await place.make(CHAT, wanted)
  const root = made.root!
  expect(upwards(root, 'CLAUDE.md')).toEqual(['Above says PEAR'])
  // The same way up as from the project.
  expect(fs.existsSync(path.join(root, '../../CLAUDE.md'))).toBe(true)
  expect(fs.existsSync(path.join(root, '../.claude/rules/deep/one.md'))).toBe(true)
  expect(upwards(root, '.claude/rules/deep/one.md')).toEqual(['Rule'])
  for (const name of ['AGENTS.md', '.claude/settings.json', '.env', '.claude/rules/key.txt'])
    expect(upwards(root, name), name).toEqual([])
  for (const name of wanted.slice(2)) expect(made.note).toContain(name)
  expect(made.note).not.toContain('CLAUDE.md')
  // For an agent whose program doesn't look there: the outermost first, and only what came.
  expect(made.brought!.map(({ place }) => place)).toEqual([path.join(root, '../../CLAUDE.md'), path.join(root, '../.claude/rules/deep/one.md')]) // prettier-ignore

  fs.writeFileSync(path.join(root, 'work.txt'), 'x')
  inCopy(root, 'add', '-A', '-f')
  const saved = await place.save(CHAT, made, 'Round 1')
  expect(saved.files.map((file) => file.path)).toEqual(['work.txt'])
  expect(inCopy(root, 'log', '--all', '-p')).not.toMatch(/PEAR|FIG/)

  // The next goal has what is ticked for it, as it is by then.
  put(path.join(up, 'AGENTS.md'), 'Above says PLUM')
  await place.make(CHAT, [names[0]!])
  expect([upwards(root, 'CLAUDE.md'), upwards(root, 'AGENTS.md')]).toEqual([[], ['Above says PLUM']]) // prettier-ignore

  const [copy] = await all.list()
  await all.remove(copy!.id, { evenWork: true })
  expect(fs.readdirSync(path.join(base, '_copies'))).toEqual([])
  expect(fs.readFileSync(names[1]!, 'utf8')).toBe('Above says PEAR')
})

test('a copy from before, without folders of its own above it, takes nothing from above', async () => {
  const { place, up, start } = placed()
  const { copy } = await start()
  const file = path.join(up, 'CLAUDE.md')
  put(file, 'PEAR')
  const made = await place.make(CHAT, [file])
  expect(made.root).toBe(copy.root)
  expect(made.note).toContain(file)
  expect(upwards(made.root!, 'CLAUDE.md')).toEqual([])
})

test('a file from above lies as many folders above the copy as above the project, whatever the folders are called', () => {
  const folder = fc.constantFrom('a', 'b', '.claude', 'rules', 'up', 'worktrees')
  const name = fc.constantFrom('CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md', '.claude/rules/x.md', '.claude/rules/d/y.md') // prettier-ignore
  fc.assert(
    fc.property(fc.array(folder, { maxLength: 4 }), fc.array(folder, { minLength: 1, maxLength: 4 }), name, (top, below, one) => {
      const [held, source] = [path.join('/', ...top), path.join('/', ...top, ...below)]
      const at = placeAbove(source, path.join(held, one))
      expect(at).not.toBeNull()
      expect(path.join(at!.folder, at!.name)).toBe(path.join(held, one))
      const copy = path.join('/w', ...below.map(() => 'x'))
      const lies = besideCopy(source, copy, at!)
      const depth = path.relative(at!.folder, source).split('/').length
      expect(lies).toBe(path.join(copy, ...Array<string>(depth).fill('..'), at!.name))
      expect(path.relative(copy, lies).startsWith('../')).toBe(true)
    }),
  ) // prettier-ignore
})

test('settings, keys and any other file from above have no place beside a copy', () => {
  for (const name of [
    '.env',
    '.claude/settings.json',
    '.claude/hooks/x.sh',
    '.mcp.json',
    '.claude/rules/x.txt',
    'README.md',
    'other/CLAUDE.md',
    '.codex/config.toml',
  ])
    // prettier-ignore
    expect(placeAbove('/p/q/own', `/p/${name}`), name).toBeNull()
  expect(placeAbove('/p/own', '/p/own/CLAUDE.md')).toBeNull()
})

test('many rules above are cut, and that is said', async () => {
  const { own, up } = placed()
  const rules = path.join(up, '.claude/rules')
  for (let n = 0; n <= ABOVE_MAX; n += 1) put(path.join(rules, `${n}.md`), 'x')
  const leftOut: LeftOut[] = [{ kind: 'rules', where: 'above', path: rules }]
  const found = await above(own, leftOut)
  expect([found.files.length, found.more, found.levels, found.note]).toEqual([ABOVE_MAX, true, 1, null]) // prettier-ignore
})
