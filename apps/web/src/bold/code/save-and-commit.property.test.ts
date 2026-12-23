import type { GitChange, GitState } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { change } from './code-test-git.ts'
import { saveAndStage } from './save-and-commit.ts'
import type { TabStorage } from './tabs-store.ts'
import { createTabsSession } from './tabs-session.ts'

// U4-11g: "Save and commit" while an agent writes in the same folder at any moment: what is committed is the text the person
// typed and what they had seen staged, or nothing is.

const KEY = 'project:score\n/work/score'
type File = { head: string; index: string; work: string; written: number }
type Agent = { at: number; act: 'write' | 'stage' | 'both' | 'commit'; path: 'a.ts' | 'b.ts' }

function folder(agent: readonly Agent[]) {
  const files = new Map<string, File>([
    ['a.ts', { head: 'a0', index: 'a1', work: 'a1', written: 0 }],
    ['b.ts', { head: 'b0', index: 'b1', work: 'b1', written: 0 }],
  ])
  let [step, commits, n] = [0, 0, 0]
  const list = (): GitChange[] =>
    [...files].flatMap(([path, { head, index, work, written }]) =>
      head === index && index === work
        ? []
        : change(path, {
            ...{ staged: head !== index, unstaged: index !== work },
            entry: `${head}/${index}-${work}.${written}`,
          }),
    )
  const state = () => ({ head: `c${commits}`, changes: list() }) as unknown as GitState
  /** The agent has its turn before each request. */
  const request = async <T>(work: () => T): Promise<T> => {
    step += 1
    for (const { act, path } of agent.filter(({ at }) => at === step)) {
      const file = files.get(path)!
      if (act === 'write' || act === 'both')
        Object.assign(file, { work: `agent${(n += 1)}`, written: file.written + 1 })
      if (act === 'stage' || act === 'both') file.index = file.work
      if (act === 'commit') {
        for (const one of files.values()) one.head = one.index
        commits += 1
      }
    }
    return work()
  }
  const refuse = () => {
    throw new ApiError(409, 'conflict', 'Something here was changed since you looked.')
  }
  const etag = ({ work }: File) => `"${work}"`
  const session = createTabsSession({
    api: {
      read: (_, path) =>
        request(() => {
          const file = files.get(path)!
          return { kind: 'text', text: file.work, etag: etag(file), eol: '\n' }
        }),
      write: (_, path, sent) =>
        request(() => {
          const file = files.get(path)!
          if (sent.etag !== etag(file))
            throw new ApiError(412, 'precondition_failed', 'Changed on disk.', { etag: etag(file) })
          Object.assign(file, { work: sent.text, written: file.written + 1 })
          return etag(file)
        }),
    },
    storage: null as TabStorage | null,
    newId: () => String((n += 1)),
    ...{ sentence: () => 'It wasn’t saved.', later: () => () => undefined },
  })
  return {
    ...{ files, session, state },
    begin: () => (step = 0),
    deps: {
      session,
      read: (path: string) =>
        request(() => {
          const file = files.get(path)!
          return { kind: 'text' as const, text: file.work, etag: etag(file), eol: '\n' as const }
        }),
      state: () => request(state),
      stage: (head: string | null, wanted: { path: string; entry: string }[]) =>
        request(() => {
          const now = state()
          if (head !== now.head) refuse()
          for (const { path, entry } of wanted)
            if (now.changes.find((one) => one.path === path)?.entry !== entry) refuse()
          for (const { path } of wanted) files.get(path)!.index = files.get(path)!.work
          return state()
        }),
    },
    /** As the server: the index half of each file, and none beside them. */
    commit: (head: string | null, wanted: readonly GitChange[]) =>
      request(() => {
        const now = state()
        const staged = now.changes.filter((one) => one.staged)
        const half = ({ entry }: GitChange) => entry.split('-')[0]
        if (head !== now.head || staged.length !== wanted.length) refuse()
        for (const one of wanted) {
          const there = staged.find(({ path }) => path === one.path)
          if (!there || half(there) !== half(one)) refuse()
        }
        return new Map(staged.map(({ path }) => [path, files.get(path)!.index]))
      }),
  }
}

test('U4-11g: whatever an agent writes in between, only the person’s text and what was seen is committed', async () => {
  const agent = fc.record({
    at: fc.integer({ min: 1, max: 9 }),
    act: fc.constantFrom('write', 'stage', 'both', 'commit'),
    path: fc.constantFrom('a.ts', 'b.ts'),
  }) as fc.Arbitrary<Agent>
  const met = { committed: 0, refused: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(agent, { maxLength: 2 }),
      fc.constantFrom('mine', 'a0'),
      async (acts, text) => {
        const at = folder(acts)
        at.session.open(KEY, 'a.ts')
        await new Promise((resolve) => setTimeout(resolve))
        at.session.type(KEY, 'a.ts', text)
        const seen = at.state()
        at.begin()
        const done =
          await saveAndStage(at.deps, KEY, { files: seen.changes, head: seen.head }, ['a.ts']) // prettier-ignore
            .then((ready) => ('problem' in ready ? null : at.commit(ready.head, ready.files)))
            .catch((error: unknown) => {
              if (error instanceof ApiError) return null
              throw error
            })
        if (done === null) return void (met.refused += 1)
        met.committed += 1
        // The same as the last commit: then there is nothing of it to commit.
        expect(done.get('a.ts')).toBe(text === 'a0' ? undefined : text)
        expect(done.get('b.ts')).toBe('b1')
        if (acts.length === 0) expect(done.size).toBe(text === 'a0' ? 1 : 2)
      },
    ),
    { numRuns: 500 },
  )
  expect(Math.min(met.committed, met.refused)).toBeGreaterThan(50)
})
