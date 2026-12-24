import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { hashOfFact } from '../../src/knowledge/memory/lines.ts'
import '../helpers/fast-check-seed.ts'
import { gitOut, makeVault } from './helpers.ts'
import { lookAt, oldAgents, reopen, tell, WORK } from './memory-helpers.ts'

// U2-13i: the Git of the notes' folder is the person's. Whatever is remembered, forgotten or moved, every commit, branch, tag, stash
// and stored object of before is still there, also in a folder that is somebody's project or one of its worktrees.

const SECRET = 'quokkas sleep at noon'
const SUMMARY = 'Memory/builder/2026/06/2026-06-01 Plans.md'
const summary = (text: string, agent = 'builder') =>
  `---\nagent: ${agent}\nsource: compaction\n---\n${text}\n`

/** What the person has in Git. `staged`: what they put aside for their next commit. */
function lookAtGit(dir: string) {
  const lines = (...args: string[]) =>
    gitOut(dir, ...args)
      .split('\n')
      .filter(Boolean)
  return {
    head: gitOut(dir, 'rev-parse', 'HEAD').trim(),
    refs: lines('for-each-ref', '--format=%(refname) %(objectname)').filter(
      (line) => !line.startsWith('refs/heads/main '),
    ),
    stash: lines('stash', 'list', '--format=%H %gs'),
    objects: lines('cat-file', '--batch-all-objects', '--batch-check=%(objectname)'),
    staged: gitOut(dir, 'diff', '--cached'),
    worktrees: lines('worktree', 'list', '--porcelain'),
  }
}

/** A project with everything a purge once destroyed; the notes' folder is its own worktree, or a linked one. */
function project(vault: string, dir: string, linked: boolean) {
  const main = linked ? path.join(dir, 'project') : vault
  const put = (at: string, rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(at, rel)), { recursive: true })
    fs.writeFileSync(path.join(at, rel), text)
  }
  fs.mkdirSync(main, { recursive: true })
  gitOut(main, 'init', '-q', '-b', linked ? 'trunk' : 'main')
  put(main, SUMMARY, summary(SECRET))
  put(main, 'Plans/old.md', `- ${SECRET}\n`)
  put(main, 'half.md', 'one\n')
  put(main, 'empty/.gitkeep', '')
  gitOut(main, 'add', '-A')
  gitOut(main, 'commit', '-q', '-m', 'Mine')
  gitOut(main, 'tag', '-a', 'first', '-m', 'first')
  gitOut(main, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  gitOut(main, 'branch', 'draft')
  if (linked) {
    fs.rmSync(vault, { recursive: true })
    gitOut(main, 'worktree', 'add', '-q', '-b', 'main', vault)
  } else gitOut(main, 'worktree', 'add', '-q', path.join(dir, 'beside'), 'draft')
  for (const text of ['stash one\n', 'stash two\n']) {
    put(vault, 'half.md', text)
    gitOut(vault, 'stash', '-q')
  }
  put(vault, 'half.md', 'two\n')
  gitOut(vault, 'add', 'half.md')
  put(vault, 'half.md', 'three\n')
}

const step = fc.constantFrom(
  ...(['remember', 'forget line', 'forget note', 'forget summary', 'edit summary'] as const),
  ...(['move in', 'move out', 'empty note', 'restart', 'scan'] as const),
)

test('in any order of remembering, forgetting, moving and starting nothing of the person’s Git is gone (property-tested)', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 7 }), fc.boolean(), async (steps, linked) => {
      const h = await worldIn(linked)
      const { vaultDir: dir } = h
      const before = h.before
      const at = (rel: string) => fs.existsSync(path.join(dir, rel))
      try {
        // Only what was remembered and forgotten: a note that moves takes along what lies about, as every save of Knowledge does.
        let quiet = true
        for (const what of steps) {
          const note = `Memory/builder/${WORK}.md`
          if (what === 'remember') await tell(h, SECRET)
          if (what === 'forget line' && at(note)) await h.vault.forgetFact(note, hashOfFact(SECRET))
          if (what === 'forget note' && at(note)) await h.vault.forgetNote(note)
          if (what === 'forget summary' && at(SUMMARY)) await h.vault.forgetNote(SUMMARY)
          if (what === 'edit summary' && at(SUMMARY)) await h.vault.writeNote(SUMMARY, { body: `${Math.random()}\n`, etag: (await h.vault.readNote(SUMMARY)).etag }) // prettier-ignore
          if (what === 'empty note') {
            fs.mkdirSync(path.join(dir, 'Memory/builder'), { recursive: true })
            fs.writeFileSync(path.join(dir, 'Memory/builder/Empty.md'), '')
            await h.vault.scanNow()
            await h.vault.forgetNote('Memory/builder/Empty.md')
          }
          const move = async (from: string, to: string) => {
            if (!at(from) || at(to)) return
            quiet = false
            await h.vault.moveNote(from, to, true)
          }
          if (what === 'move in') await move('Plans/old.md', 'Memory/builder/old.md')
          if (what === 'move out') await move('Memory/builder/old.md', 'Plans/old.md')
          if (what === 'restart') await reopen(h)
          if (what === 'scan') await h.vault.scanNow()

          const now = lookAtGit(dir)
          expect(now.refs).toEqual(before.refs)
          expect(now.stash).toEqual(before.stash)
          expect(now.stash).toHaveLength(2)
          expect(new Set(now.objects)).toEqual(new Set([...now.objects, ...before.objects]))
          expect(now.worktrees.length).toBe(before.worktrees.length)
          // The branch only ever goes on from where it was.
          gitOut(dir, 'merge-base', '--is-ancestor', before.head, 'HEAD')
          if (quiet) expect([what, now.staged]).toEqual([what, before.staged])
          // What is remembered now gets into no commit; the old summary goes on as it was.
          const files = gitOut(dir, 'ls-files', 'Memory').split('\n').filter(Boolean)
          expect(files.filter((rel) => rel !== SUMMARY)).toEqual([])
        }
        gitOut(dir, 'fsck', '--strict')
      } finally {
        await h.cleanup()
      }
    }),
    { numRuns: 20 },
  )
}, 240_000)

/** The first start of this Score in such a folder. */
async function worldIn(linked: boolean) {
  let before: ReturnType<typeof lookAtGit> | undefined
  let clock = Date.parse('2026-12-24T08:00:00.000Z')
  const h = await makeVault({
    // Each save a minute after the last: Score adds to its own commit of just now, which is not what is asked here.
    now: () => (clock += 61_000),
    prepare(dir, vaultDir, db) {
      oldAgents(db, { builder: false })
      project(vaultDir, dir, linked)
      before = lookAtGit(vaultDir)
    },
  })
  const first = lookAtGit(h.vaultDir)
  // The start itself makes no commit, and moves or stages nothing.
  expect(first).toEqual(before)
  return Object.assign(h, { before: first })
}

test('nothing is deleted on a second computer that pulls, and an old commit takes nothing away that Score can’t bring back', async () => {
  const h = await worldIn(false)
  const { vaultDir: dir } = h
  const beside = fs.mkdtempSync(path.join(os.tmpdir(), 'score-kn-second-'))
  try {
    gitOut(dir, 'commit', '-q', '-m', 'Mine again', '--', 'half.md')
    const second = path.join(beside, 'vault')
    gitOut(beside, 'clone', '-q', dir, second)
    await tell(h, 'Ships on Fridays')
    await h.vault.writeNote('Plans/new.md', { body: 'x\n', etag: null })
    gitOut(second, 'pull', '-q')
    expect(fs.existsSync(path.join(second, SUMMARY))).toBe(true)
    expect(fs.existsSync(path.join(second, 'Plans/new.md'))).toBe(true)
    // What is new stays on this computer.
    expect(fs.existsSync(path.join(second, `Memory/builder/${WORK}.md`))).toBe(false)

    // An old commit has a file where memory is kept now, and Git writes over files that it was told to leave out.
    const loose = 'Memory/builder/loose.md'
    gitOut(dir, 'checkout', '-q', '-b', 'old', 'first')
    fs.mkdirSync(path.join(dir, 'Memory/builder'), { recursive: true })
    fs.writeFileSync(path.join(dir, loose), 'old words\n')
    gitOut(dir, 'add', '-f', loose)
    gitOut(dir, 'commit', '-q', '-m', 'Old')
    gitOut(dir, 'checkout', '-q', 'main')
    await h.vault.scanNow()
    await h.vault.remember({ agentId: 'builder', text: 'new words', note: 'loose', author: 'you' })
    gitOut(dir, 'checkout', '-q', 'old')
    await h.vault.scanNow()
    gitOut(dir, 'checkout', '-q', 'main')
    await h.vault.scanNow()
    expect(fs.existsSync(path.join(dir, loose))).toBe(false)
    const [gone, , lost] = await h.vault.history(loose)
    expect(gone!.message).toBe('The file was taken away')
    expect(lookAt(h)!.files.map((file) => file.path)).not.toContain(loose)
    await h.vault.restoreNote(loose, lost!.commit)
    expect(fs.readFileSync(path.join(dir, loose), 'utf8')).toContain('new words')
  } finally {
    fs.rmSync(beside, { recursive: true, force: true })
    await h.cleanup()
  }
}, 60_000)

test('an older copy in Git is told of before the person answers, wherever a branch or tag has it', async () => {
  const h = await worldIn(false)
  try {
    const git = async (rel: string) => (await h.vault.memoryKept(rel)).git
    expect(await h.vault.memoryKept(SUMMARY)).toMatchObject({ git: 'yes', tracked: true })
    const { path: fresh } = await tell(h, 'Ships on Fridays')
    expect(await h.vault.memoryKept(fresh)).toMatchObject({
      ...{ git: 'no', tracked: false },
      lines: [{ text: 'Ships on Fridays', now: true }],
    })
    // From another place, by its earlier path; copied there by hand, by its words.
    await h.vault.moveNote('Plans/old.md', 'Memory/builder/old.md', true)
    expect(await git('Memory/builder/old.md')).toBe('yes')
    fs.writeFileSync(path.join(h.vaultDir, 'Memory/builder/copy.md'), `- ${SECRET}\n`)
    await h.vault.scanNow()
    expect(await git('Memory/builder/copy.md')).toBe('maybe')
    // A folder that Git can't be asked about.
    fs.renameSync(path.join(h.vaultDir, '.git'), path.join(h.dir, 'away.git'))
    expect(await git(fresh)).toBe('maybe')
  } finally {
    await h.cleanup()
  }
})
