import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { missingFrom, missingIn } from '../../../src/code/copies/left-out.ts'
import { failing, copies, CHAT, everything } from './helpers.ts'

// What a coding program would read in the project and not in its copy (decision 239).

const made: string[] = []
afterEach(() => {
  for (const folder of made.splice(0)) fs.rmSync(folder, { recursive: true })
})
function folder(names: readonly string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'score-left-'))
  made.push(root)
  put(root, ...names)
  return root
}
function put(root: string, ...names: string[]): void {
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), 'x')
  }
}

const READ = [
  ...['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', '.mcp.json', '.codex/config.toml'],
  ...['.claude/settings.json', '.claude/settings.local.json', '.claude/CLAUDE.md'],
  ...['.claude/rules/a.md', '.claude/rules/deep/é \n.md', '.claude/skills/one/SKILL.md'],
  ...['.claude/agents/x.md', '.claude/commands/y.md', '.claude/hooks/z.sh'],
]
const NOT_READ = ['src/a.ts', 'docs/CLAUDE.md.txt', '.claude/other.txt', '.codex/more', 'local.env']

test('exactly the files that a program reads and the copy lacks are named, by the copy as by Git’s list', async () => {
  const some = fc.subarray([...READ, ...NOT_READ])
  await fc.assert(
    fc.asyncProperty(some, some, async (inProject, inCopy) => {
      const [project, copy] = [folder(inProject), folder(inCopy)]
      const before = [everything(project), everything(copy)]
      const wanted = inProject.filter((name) => READ.includes(name) && !inCopy.includes(name))
      for (const found of [
        await missingIn(project, copy),
        await missingFrom(project, new Set(inCopy)),
      ]) {
        expect(found.names.toSorted()).toEqual(wanted.toSorted())
        expect(found.more).toBe(false)
      }
      expect([everything(project), everything(copy)]).toEqual(before)
    }),
    { numRuns: 60 },
  )
})

const ownOf = async (h: ReturnType<typeof copies>) => {
  const { leftOut, leftOutMore } = await h.copies.look(CHAT)
  const names = leftOut
    .filter(({ where }) => where === 'project')
    .map(({ kind, path: file }) => [kind, path.relative(h.at.at.own, file)])
  return { names, more: leftOutMore }
}

test('many files that are committed hide none that isn’t', async () => {
  const h = copies()
  const { own } = h.at.at
  put(own, ...Array.from({ length: 320 }, (_, n) => `.claude/skills/s${n}/SKILL.md`))
  h.at.run('add', '.claude')
  h.at.run('commit', '-qm', 'Skills')
  put(own, '.claude/settings.local.json', '.mcp.json', '.codex/config.toml', '.claude/hooks/x.sh')
  const names = [
    ...[
      ['settings', '.claude/settings.local.json'],
      ['settings', '.codex/config.toml'],
    ],
    ...[
      ['settings', '.mcp.json'],
      ['checks', '.claude/hooks/x.sh'],
    ],
  ]
  expect(await ownOf(h)).toEqual({ names, more: false })
  const { copy } = await h.start()
  expect([copy.leftOut.length, copy.leftOutMore]).toEqual([names.length, false])
})

test('where there are too many to list or to look at, it is said', async () => {
  const many = folder(Array.from({ length: 301 }, (_, n) => `.claude/rules/${n}.md`))
  put(many, 'CLAUDE.local.md')
  const cut = await missingFrom(many, new Set())
  expect([cut.names.length, cut.names[0], cut.more]).toEqual([300, 'CLAUDE.local.md', true])
  fs.rmSync(path.join(many, '.claude/rules/0.md'))
  fs.rmSync(path.join(many, '.claude/rules/1.md'))
  expect(await missingFrom(many, new Set())).toMatchObject({ more: false })

  const empty = folder(['.claude/settings.local.json'])
  for (let n = 0; n < 5000; n += 1)
    fs.mkdirSync(path.join(empty, '.claude/skills', String(n)), { recursive: true })
  expect(await missingFrom(empty, new Set())).toEqual({
    names: ['.claude/settings.local.json'],
    more: true,
  })
})

test('a link counts as one thing, and what lies behind it isn’t looked at', async () => {
  const h = copies()
  const { own, outside } = h.at.at
  put(outside, 'cfg/settings.json', 'cfg/rules/private-name.md')
  fs.symlinkSync(path.join(outside, 'cfg'), path.join(own, '.claude'))
  expect((await ownOf(h)).names).toEqual([['settings', '.claude']])
  h.at.run('add', '.claude')
  h.at.run('commit', '-qm', 'A link')
  expect((await ownOf(h)).names).toEqual([])
  expect((await h.start()).copy.leftOut.map(({ kind }) => kind)).toEqual([])

  const deeper = folder(['.claude/rules/mine.md'])
  fs.mkdirSync(path.join(deeper, '.claude/skills'))
  fs.symlinkSync(path.join(outside, 'cfg'), path.join(deeper, '.claude/skills/theirs'))
  fs.symlinkSync(path.join(outside, 'cfg'), path.join(deeper, '.claude/agents'))
  expect((await missingFrom(deeper, new Set())).names).toEqual([
    ...['.claude/rules/mine.md', '.claude/skills/theirs', '.claude/agents'],
  ])
})

test('when Git can’t say what the main branch has, the list says it may lack some', async () => {
  const h = copies()
  put(h.at.at.own, 'CLAUDE.local.md', '.claude/rules/mine.md')
  h.at.box.bin = failing(h, 'ls-tree', 'exit 3')
  expect(await ownOf(h)).toEqual({ names: [['instructions', 'CLAUDE.local.md']], more: true })
})
