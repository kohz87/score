import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import { hasKeys } from '../../../src/code/copies/keys-in.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { NO_ROWS } from '../git/helpers.ts'
import { CHAT, copies, inCopy } from './helpers.ts'

// Decision 241, with real Git: a copy that an agent left in a state that can't be committed, the worktrees of sub-agents, and files
// with keys. Nothing is lost, nothing false is committed, and the next goal begins all the same.

vi.setConfig({ testTimeout: 120_000 })

function placed() {
  const all = copies()
  const { at, policy } = all
  const git = createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }) // prettier-ignore
  return { ...all, place: createGoalPlace({ copies: all.copies, git, spawn: makeCheckSpawner(policy) }) } // prettier-ignore
}
const put = (root: string, name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  fs.writeFileSync(path.join(root, name), text)
}
/** Two sides that don't fit, and a merge of them that stopped halfway. */
function openMerge(root: string, branch: string, side = 'side') {
  put(root, 'f.txt', 'a')
  inCopy(root, 'add', '.')
  inCopy(root, 'commit', '-qm', 'a')
  inCopy(root, 'switch', '-qc', side)
  put(root, 'f.txt', 'b')
  inCopy(root, 'commit', '-qam', 'b')
  inCopy(root, 'switch', '-q', branch)
  put(root, 'f.txt', 'c')
  inCopy(root, 'commit', '-qam', 'c')
  expect(() => inCopy(root, 'merge', side)).toThrow()
}
/** One that has no commit yet, with a file. */
function repositoryIn(root: string, name: string) {
  fs.mkdirSync(path.join(root, name), { recursive: true })
  inCopy(path.join(root, name), 'init', '-q')
  put(root, `${name}/work.txt`, 'inner work')
}
const keptIn = (root: string) =>
  inCopy(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/kept-*').split('\n').filter(Boolean) // prettier-ignore

test('a merge left open is said and not committed; finished, all is as usual', async () => {
  const { place } = placed()
  const made = await place.make(CHAT, [])
  const root = made.root!
  openMerge(root, made.branch!)
  const tip = inCopy(root, 'rev-parse', 'HEAD')
  for (const message of [null, 'Round 1'])
    expect(await place.save(CHAT, made, message)).toMatchObject({ commit: null, trouble: expect.stringContaining('isn’t finished') }) // prettier-ignore
  expect(inCopy(root, 'rev-parse', 'HEAD')).toBe(tip)
  expect(fs.existsSync(path.join(root, '.git/MERGE_HEAD'))).toBe(true)
  put(root, 'f.txt', 'both')
  inCopy(root, 'commit', '-qam', 'Joined')
  expect(await place.save(CHAT, made, 'Round 1')).toMatchObject({ trouble: null, files: [{ path: 'f.txt' }] }) // prettier-ignore
})

test('the next goal begins clean after a merge, a rebase, another branch, no commit or a repository inside, and all is kept', async () => {
  const { place, at } = placed()
  const leave: Record<string, (root: string, branch: string) => void> = {
    merge: (root, branch) => openMerge(root, branch),
    rebase(root, branch) {
      openMerge(root, branch, 'other-side')
      inCopy(root, 'merge', '--abort')
      expect(() => inCopy(root, 'rebase', 'other-side')).toThrow()
    },
    branch(root) {
      inCopy(root, 'switch', '-qc', 'elsewhere')
      put(root, 'open.txt', 'open')
    },
    orphan(root) {
      inCopy(root, 'switch', '-q', '--orphan', 'nothing')
      put(root, 'open.txt', 'open')
    },
    inside(root) {
      repositoryIn(root, 'in [here]')
      put(root, 'open.txt', 'open')
    },
    main(root) {
      inCopy(root, 'switch', '-q', 'main')
      put(root, 'own.txt', 'own')
      inCopy(root, 'add', '.')
      inCopy(root, 'commit', '-qm', 'On main')
    },
  }
  const head = at.run('rev-parse', 'HEAD').trim()
  let made = await place.make(CHAT, [])
  for (const [name, mess] of Object.entries(leave)) {
    const root = made.root!
    const before = keptIn(root)
    mess(root, made.branch!)
    const lost = inCopy(root, 'rev-parse', '--verify', name === 'orphan' ? 'main' : 'HEAD').trim()
    const next = await place.make(CHAT, [])
    const kept = keptIn(root).filter((one) => !before.includes(one))
    expect([name, kept.length]).toEqual([name, 1])
    expect(next.note).toContain(kept[0]!)
    expect(inCopy(root, 'rev-parse', 'HEAD').trim()).toBe(head)
    expect(inCopy(root, 'status', '--porcelain')).toBe('')
    expect(inCopy(root, 'symbolic-ref', '--short', 'HEAD').trim()).toBe(next.branch)
    if (name !== 'orphan') inCopy(root, 'merge-base', '--is-ancestor', lost, kept[0]!)
    if (['branch', 'orphan', 'inside'].includes(name))
      expect(inCopy(root, 'show', `${kept[0]}:open.txt`)).toBe('open')
    if (name === 'inside') {
      expect(inCopy(root, 'ls-tree', '-r', kept[0]!)).not.toContain('160000')
      expect(fs.readFileSync(path.join(root, '.git/score-kept', kept[0]!, '0/in [here]/work.txt'), 'utf8')).toBe('inner work') // prettier-ignore
    }
    expect(await place.save(CHAT, next, null)).toMatchObject({ trouble: null, files: [] })
    made = next
  }
  // With nothing open nothing is kept and nothing is said.
  expect((await place.make(CHAT, [])).note).toBeNull()
  // One that an agent took the name of.
  const [, id, n] = /^work-(\w+)-(\d+)$/.exec((await place.make(CHAT, [])).branch!)!
  inCopy(made.root!, 'branch', `work-${id}-${Number(n) + 1}`)
  expect((await place.make(CHAT, [])).branch).toMatch(new RegExp(`^work-${id}-${Number(n) + 1}-`))
})

test('a repository inside is said by its name and never committed; the rest is', async () => {
  const { place } = placed()
  const made = await place.make(CHAT, [])
  const root = made.root!
  repositoryIn(root, 'inner')
  put(root, 'mine.txt', 'x')
  const saved = await place.save(CHAT, made, 'Round 1')
  expect(saved).toMatchObject({ files: [{ path: 'mine.txt' }], trouble: expect.stringMatching(/^inner is a repository/) }) // prettier-ignore
  expect(inCopy(root, 'ls-tree', '-r', '--name-only', 'HEAD')).not.toContain('inner')
  // One with a commit would become a link that leads nowhere, also when the agent staged it itself.
  inCopy(path.join(root, 'inner'), 'add', '.')
  inCopy(path.join(root, 'inner'), 'commit', '-qm', 'x')
  inCopy(root, 'add', 'inner')
  expect((await place.save(CHAT, made, 'Round 2')).trouble).toMatch(/^inner is/)
  expect(inCopy(root, 'ls-tree', '-r', 'HEAD')).not.toContain('160000')
})

test('a sub-agent’s worktree is no change and is never committed; work left there is said until it is merged', async () => {
  const { place } = placed()
  const made = await place.make(CHAT, [])
  const root = made.root!
  const first = await place.save(CHAT, made, null)
  inCopy(root, 'worktree', 'add', '-q', '-b', 'sub', '.claude/worktrees/sub')
  const own = path.join(root, '.claude/worktrees/sub')
  expect(await place.save(CHAT, made, null)).toEqual(first)
  put(own, 'x.txt', 'x')
  expect(await place.save(CHAT, made, 'Round 1')).toMatchObject({ tree: first.tree, leftBehind: ['.claude/worktrees/sub'] }) // prettier-ignore
  inCopy(own, 'add', '.')
  inCopy(own, 'commit', '-qm', 'By the sub-agent')
  // The agent takes everything, by force.
  put(root, 'mine.txt', 'x')
  inCopy(root, 'add', '-A')
  expect(inCopy(root, 'ls-files', '.claude')).toBe('')
  inCopy(root, 'add', '-f', '.claude/worktrees/sub')
  const saved = await place.save(CHAT, made, 'Round 2')
  expect(saved).toMatchObject({ files: [{ path: 'mine.txt' }], leftBehind: ['.claude/worktrees/sub'], trouble: null }) // prettier-ignore
  expect(inCopy(root, 'ls-tree', '-r', 'HEAD')).not.toMatch(/160000|worktrees/)
  inCopy(root, 'merge', '-q', '--no-edit', 'sub')
  expect(await place.save(CHAT, made, 'Round 3')).toMatchObject({ leftBehind: [], trouble: null })
  // What an earlier goal left there isn't this one's.
  put(own, 'more.txt', 'x')
  expect((await place.save(CHAT, made, null)).leftBehind).toHaveLength(1)
  const next = await place.make(CHAT, [])
  expect((await place.save(CHAT, next, null)).leftBehind).toEqual([])
  expect(fs.readFileSync(path.join(own, 'more.txt'), 'utf8')).toBe('x')
})

test('a file with a key in it isn’t offered, doesn’t come along, and is named', async () => {
  const { place, at } = placed()
  at.put('CLAUDE.local.md', 'Mine')
  at.put('.mcp.json', '{"mcpServers":{"a":{"command":"x","env":{"TOKEN":"made-up"}}}}')
  const look = await place.look(CHAT)
  expect(look.leftOut).toEqual(['CLAUDE.local.md'])
  expect(look.notes.join(' ')).toMatch(/\.mcp\.json seems to have a key/)
  const made = await place.make(CHAT, ['CLAUDE.local.md', '.mcp.json'])
  expect(fs.existsSync(path.join(made.root!, '.mcp.json'))).toBe(false)
  expect(made.note).toContain('.mcp.json')
})

test('a file that comes along again is as it is in the project now', async () => {
  const { place, at } = placed()
  at.put('CLAUDE.local.md', 'OLD')
  await place.make(CHAT, ['CLAUDE.local.md'])
  at.put('CLAUDE.local.md', 'NEW')
  const { root, note } = await place.make(CHAT, ['CLAUDE.local.md'])
  expect(fs.readFileSync(path.join(root!, 'CLAUDE.local.md'), 'utf8')).toBe('NEW')
  expect(note).not.toContain('CLAUDE.local.md')
})

test('a value given to a server counts as a key wherever it stands; the name of a variable doesn’t', () => {
  const value = fc.stringMatching(/^[A-Za-z0-9]{4,20}$/)
  const at = fc.constantFrom<(one: string) => unknown>(
    (one) => ({ env: { ANY: one } }),
    (one) => ({ headers: { 'X-Any': one } }),
    (one) => ({ args: ['--api-key', one] }),
    (one) => ({ args: ['go', `--token=${one}`] }),
    (one) => ({ url: `https://example.test/mcp?api_key=${one}` }),
  )
  fc.assert(
    fc.property(value, at, (one, server) => {
      const text = (given: string) => JSON.stringify({ mcpServers: { a: { command: 'x', ...(server(given) as object) } } }) // prettier-ignore
      expect(hasKeys('.mcp.json', text(one))).toBe(true)
      expect(hasKeys('.mcp.json', text(`\${${one}}`))).toBe(false)
    }),
  )
  expect(hasKeys('.claude/settings.local.json', '{"env":{"NODE_ENV":"test"},"permissions":{"allow":["Bash(npm test)"]}}')).toBe(false) // prettier-ignore
  expect(hasKeys('.claude/settings.local.json', '{"env":{"API_KEY":"made-up"}}')).toBe(true)
  expect(hasKeys('CLAUDE.md', 'Never print a token or a key.')).toBe(false)
})
