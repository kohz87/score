import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { AUTHOR, gitIn, seen, staged, work, type Work } from './helpers.ts'

// A person stages, unstages, commits, switches and discards while an agent writes, also between two commands of one act.

const FILES = ['a.txt', 'b.txt', 'c.txt', 'd/e.txt']
const step = fc.record({
  act: fc.constantFrom('stage', 'unstage', 'commit', 'discard', 'discard', 'undo', 'switch'),
  which: fc.subarray(FILES, { minLength: 1 }),
  /** Written before the person looks. */
  first: fc.subarray(FILES),
  stagedByAgent: fc.boolean(),
  /** Before which of the act's commands the agent writes `file`; 0: before the box starts. Most often: not at all. */
  agentAt: fc.option(fc.nat({ max: 9 }), { freq: 2 }),
  file: fc.constantFrom(...FILES),
})

/** A `git` that lets the agent write once, just before the command with that number. */
function interrupter(at: Work): { arm(n: number, file: string, text: string): void } {
  const bin = path.join(at.home, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  const [left, job] = ['left', 'job'].map((name) => path.join(bin, name))
  const script = `#!/bin/sh
if [ -f '${job}' ]; then
  n=$(cat '${left}')
  if [ "$n" -le 1 ]; then sh '${job}'; rm '${job}'; else echo $((n - 1)) > '${left}'; fi
fi
exec /usr/bin/git "$@"
`
  fs.writeFileSync(path.join(bin, 'git'), script, { mode: 0o755 })
  at.box.bin = bin
  return {
    arm(n, file, text) {
      const target = path.join(at.root, file)
      fs.writeFileSync(left!, String(n))
      fs.writeFileSync(
        job!,
        `mkdir -p '${path.dirname(target)}'\nprintf %s '${text}' > '${target}'\n`,
      )
    },
  }
}

const inFolder = (at: Work) => FILES.flatMap((file) => at.text(file) ?? [])
const inIndex = (at: Work) =>
  at.run('ls-files', '-s', '-z').split('\0').filter(Boolean).map((line) => at.run('cat-file', 'blob', line.split(' ')[1]!)) // prettier-ignore
/** Every text of a commit, of Git's objects and of the copies for Undo. */
function kept(at: Work): Set<string> {
  const texts = new Set([...inFolder(at)])
  const objects = gitIn(at.root, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)']) // prettier-ignore
  for (const line of objects.split('\n'))
    if (line.startsWith('blob ')) texts.add(at.run('cat-file', 'blob', line.slice(5)))
  const base = path.join(at.home, 'code/undo', at.folder.key)
  for (const name of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    if (name.endsWith('.names')) continue
    const items = JSON.parse(inflateRawSync(fs.readFileSync(path.join(base, name))).toString())
    for (const { work: file } of items as { work: { data: string } | null }[])
      if (file) texts.add(Buffer.from(file.data, 'base64').toString())
  }
  return texts
}

test('U4-4c: no text is lost: it is in the folder, in Git, or in the copy for Undo', async () => {
  let run = 0
  const counts: Record<string, number> = {}
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 6 }), async (steps) => {
      const at = work(path.join(dir, String((run += 1))))
      const agent = interrupter(at)
      let texts = 0
      let undo: string | null = null
      const next = () => `text ${(texts += 1)}`
      for (const { act, which, first, stagedByAgent, agentAt, file } of steps) {
        for (const one of first) at.put(one, next())
        if (stagedByAgent && first[0]) at.run('add', '--', first[0])
        const state = await at.state()
        const changed = state.changes
          .map((change) => change.path)
          .filter((one) => which.includes(one))
        const before = {
          folder: new Map(FILES.map((one) => [one, at.text(one)])),
          index: inIndex(at),
        }
        const added = agentAt === null ? null : next()
        const job = path.join(at.home, 'bin/job')
        if (added !== null && agentAt === 0) at.box.before = () => at.put(file, added)
        else if (added !== null) agent.arm(agentAt!, file, added)
        const wanted = () => seen(state, ...changed)
        const done = async (): Promise<unknown> => {
          if (act === 'undo') return undo && at.git.undo(at.folder, undo)
          if (act === 'switch')
            return at.git.switch(at.folder, { head: state.head, branch: `b${texts}`, create: true })
          if (act === 'commit')
            return staged(state).files.length && at.git.commit(at.folder, { ...staged(state), message: 'x' }, AUTHOR) // prettier-ignore
          if (changed.length === 0) return null
          if (act !== 'discard') return at.git[act](at.folder, wanted())
          const answer = await at.git.discard(at.folder, wanted())
          undo = answer.undo.id
          return answer
        }
        const how = await done().then(
          (answer) => (answer ? 'done' : 'nothing'),
          (error: { code?: string }) => error.code ?? String(error),
        )
        // Refused, or done: never half done, and never an error nobody thought of.
        expect(['done', 'nothing', 'conflict']).toContain(how)
        counts[`${act} ${how}`] = (counts[`${act} ${how}`] ?? 0) + 1
        const wrote = added !== null && !fs.existsSync(job) && at.box.before === null
        at.box.before = null
        fs.rmSync(job, { force: true })
        const now = kept(at)
        for (const [one, text] of before.folder)
          // The agent itself wrote over this one.
          if (text !== null && !(wrote && one === file))
            expect(now, `${act}: ${text}`).toContain(text)
        for (const text of before.index) expect(now, `${act}: ${text}, staged`).toContain(text)
        if (wrote) expect(now, `${act}: ${added}, the agent’s`).toContain(added)
      }
    }),
    { numRuns: 40 },
  )
  // Each act was really done, and refused where it can be.
  for (const key of [
    'stage done',
    'unstage done',
    'commit done',
    'discard done',
    'discard conflict',
    'undo done',
  ])
    // prettier-ignore
    expect(counts[key], `${key} in ${JSON.stringify(counts)}`).toBeGreaterThan(0)
}, 180_000)

test('U4-4c: discard and then undo gives back the folder and the index, whatever was changed', async () => {
  let run = 0
  const text = fc.constantFrom('a\n', 'b\n', 'x', 'y\r\n', '')
  const change = fc.record({ staged: fc.option(text), folder: fc.option(text), link: fc.boolean() })
  await fc.assert(
    fc.asyncProperty(fc.array(change, { minLength: 4, maxLength: 4 }), async (changes) => {
      const at = work(path.join(dir, `u${(run += 1)}`))
      const set = (file: string, value: string | null, link = false) => {
        fs.rmSync(path.join(at.root, file), { force: true })
        if (value === null) return
        at.put(file, value)
        if (!link || value === '') return
        fs.rmSync(path.join(at.root, file))
        fs.symlinkSync(value, path.join(at.root, file))
      }
      for (const [n, { staged: first, folder, link }] of changes.entries()) {
        const file = FILES[n]!
        set(file, first)
        at.run('add', '-A', '.')
        set(file, folder, link)
      }
      const look = () => [
        at.run('ls-files', '-s'),
        FILES.map((file) => {
          const info = fs.lstatSync(path.join(at.root, file), { throwIfNoEntry: false })
          return info && [info.mode, info.isSymbolicLink() ? fs.readlinkSync(path.join(at.root, file)) : at.text(file)] // prettier-ignore
        }),
      ]
      const [state, before] = [await at.state(), look()]
      if (state.changes.length === 0) return
      const all = seen(state, ...state.changes.map((one) => one.path))
      const { undo, git } = await at.git.discard(at.folder, all)
      expect(git.changes).toEqual([])
      await at.git.undo(at.folder, undo.id)
      expect(look()).toEqual(before)
    }),
    { numRuns: 25 },
  )
}, 120_000)
