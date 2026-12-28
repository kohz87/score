import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { place } from '../helpers.ts'
import { world } from '../remote/helpers.ts'
import { commitIn, copies, everything, IGNORED, inCopy, SECRET, type Copies } from './helpers.ts'

// Any order of jobs, removals and what a person and an agent do in between (decision 239). After each act of Score: the project is
// bit for bit what it was, and so is everything else but Score's place; and no copy has a file that Git ignores in the project.

/** What the agent or the person does; `root`: the copy, when there is one. */
const DEEDS = {
  commit: (_: Copies, root: string, n: number) => void commitIn(root, `agent-${n}.txt`, 'x'),
  leaveOpen: (_: Copies, root: string, n: number) =>
    fs.writeFileSync(path.join(root, `open-${n}.txt`), 'x'),
  tidyUp: (_: Copies, root: string) => {
    inCopy(root, 'reset', '-q', '--hard')
    inCopy(root, 'clean', '-fdq')
  },
  onMain: (_: Copies, root: string) => void inCopy(root, 'switch', '-q', 'main'),
  stash: (_: Copies, root: string) => void inCopy(root, 'stash', '-q', '--include-untracked'),
  // Links out of the copy, to a folder and to a file; and folders nobody may write in.
  links: (h: Copies, root: string, n: number) => {
    fs.symlinkSync(h.at.at.outside, path.join(root, `out-${n}`))
    fs.symlinkSync(path.join(h.at.at.own, 'a.txt'), path.join(root, `file-${n}.env`))
    const closed = path.join(root, 'node_modules', String(n), 'in')
    fs.mkdirSync(closed, { recursive: true })
    fs.symlinkSync(h.at.at.own, path.join(closed, 'project'))
    fs.chmodSync(closed, 0o555)
  },
  linkedGit: (h: Copies, root: string) => {
    fs.rmSync(path.join(root, '.git'), { recursive: true, force: true })
    fs.symlinkSync(path.join(h.at.at.own, '.git'), path.join(root, '.git'))
  },
  linkedTransfer: (h: Copies, root: string) => {
    fs.rmSync(path.join(root, '.git/score-transfer'), { recursive: true, force: true })
    fs.symlinkSync(h.at.at.outside, path.join(root, '.git/score-transfer'))
  },
  linkedCopy: (h: Copies, root: string) => {
    execFileSync('chmod', ['-R', 'u+w', root], { stdio: 'ignore' })
    fs.rmSync(root, { recursive: true, force: true })
    fs.symlinkSync(h.at.at.own, root)
  },
  // The person's own work in the project.
  projectCommit: (h: Copies, _: string, n: number) => void h.at.commit(`person-${n}.txt`, 'x'),
  projectOpen: (h: Copies, _: string, n: number) => h.at.put('a.txt', `open ${n}\n`),
  projectIgnored: (h: Copies, _: string, n: number) => h.at.put(`uploads/${n}/x.sqlite`, SECRET),
  projectMerge: (h: Copies, root: string) => {
    h.at.run('stash', '-q')
    h.at.run('pull', '-q', '--no-rebase', root, 'HEAD')
  },
} as const
type Deed = keyof typeof DEEDS
const act = fc.oneof(
  { weight: 3, arbitrary: fc.constant({ do: 'job' as const }) },
  {
    weight: 1,
    arbitrary: fc.record({ do: fc.constant('remove' as const), evenWork: fc.boolean() }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('deed' as const),
      deed: fc.constantFrom(...(Object.keys(DEEDS) as Deed[])),
    }),
  },
)

test('any order of jobs and removals: only Score’s place changes, and no ignored file is ever in a copy', async () => {
  const seen = new Map<string, number>()
  const tell = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1)
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 3, maxLength: 12 }), async (acts) => {
      execFileSync('chmod', ['-R', 'u+w', dir])
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir)
      const h = copies({}, world(place()))
      const outside = path.join(h.at.at.outside, 'theirs.txt')
      fs.writeFileSync(outside, 'theirs')
      const others = () => everything(h.at.at.home, [h.place, h.at.home])
      let root = path.join(h.place, 'none')
      for (const [n, one] of acts.entries()) {
        if (one.do === 'deed') {
          try {
            DEEDS[one.deed](h, root, n)
          } catch {
            // Nothing to do it with.
          }
          continue
        }
        const before = others()
        const [copy] = await h.copies.list()
        try {
          if (one.do === 'job') {
            const made = await h.start()
            root = made.copy.root
            tell(made.copy.jobs === 1 ? 'made' : 'next')
            const files = inCopy(root, 'ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n')
            for (const name of IGNORED) expect(files).not.toContain(name)
            expect(inCopy(root, 'rev-parse', 'HEAD').trim()).toBe(h.at.head())
            expect(inCopy(root, 'status', '--porcelain')).toBe('')
            expect(path.dirname(fs.realpathSync(root))).toBe(h.place)
          } else if (copy) {
            await h.copies.remove(copy.id, { evenWork: one.evenWork })
            tell('removed')
            expect(fs.existsSync(root)).toBe(false)
          }
        } catch (error) {
          // A refusal, in words; nothing else may be thrown.
          expect((error as { status?: number }).status, String(error)).toBeGreaterThanOrEqual(400)
          tell(one.do === 'job' ? 'job refused' : 'removal refused')
        }
        expect(others()).toEqual(before)
        const rows = await h.copies.list()
        // Not in a file, nor in any text that Git keeps there; grep follows no link that it finds on its way.
        for (const { root: its } of rows) {
          if (fs.lstatSync(its).isSymbolicLink()) continue
          expect(() => execFileSync('grep', ['-rq', SECRET, its])).toThrow()
          if (fs.existsSync(path.join(its, '.git')))
            expect(inCopy(its, 'cat-file', '--batch-all-objects', '--batch')).not.toContain(SECRET)
        }
        expect(fs.existsSync(h.place) ? fs.readdirSync(h.place) : []).toEqual(
          rows.map(({ id }) => id),
        )
        expect(fs.readFileSync(outside, 'utf8')).toBe('theirs')
      }
      expect(h.errors).toEqual([])
    }),
    {
      numRuns: 40,
      // Each trap right before each act that could walk into it.
      examples: (['links', 'linkedGit', 'linkedTransfer', 'linkedCopy'] as const).flatMap((deed) =>
        [{ do: 'remove' as const, evenWork: true }, { do: 'job' as const }].map((last) => [
          [{ do: 'job' as const }, { do: 'deed' as const, deed }, last],
        ]),
      ) as [(typeof act extends fc.Arbitrary<infer T> ? T : never)[]][],
    },
  )
  execFileSync('chmod', ['-R', 'u+w', dir])
  for (const what of ['made', 'next', 'removed', 'job refused', 'removal refused'])
    expect(seen.get(what), what).toBeGreaterThan(0)
}, 300_000)
