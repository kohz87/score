import fc from 'fast-check'
import { expect, test } from 'vitest'
import { filesOf, JOB_FILES, ownPath, type Made } from '../../src/domain/exchanges/chat-files.ts'
import { isBlockedEntry } from '../../src/workspace/workspace-content.ts'

// U18-a, U18-b: each file of a job once whatever the order it was recorded in, and never a path outside the maker's folder.

const agent = fc.constantFrom('builder', 'designer')
const at = fc.nat(5).map((second) => `2026-12-23T08:00:0${second}.000Z`)
const name = fc.constantFrom('a.md', 'b.html', '.notes', '.env', 'id_rsa', 'c d.txt')
const inner = fc.array(fc.constantFrom('site', 'docs', '.', '.git'), { maxLength: 3 })
const folders = new Map([
  ['builder', ['/work/builder', '/srv/real/builder']],
  ['designer', ['/work/designer']],
])
const recorded = fc
  .record({
    start: fc.constantFrom(
      '',
      './',
      '/work/builder/',
      '/srv/real/builder/',
      '/work/designer/',
      '/etc/',
      '../',
      '~/',
    ),
    inner,
    name,
  })
  .map((one) => one.start + [...one.inner, one.name].join('/'))
const made: fc.Arbitrary<Made> = fc.oneof(
  fc.record({ source: fc.constant('written' as const), agentId: agent, at, path: recorded }),
  fc.record({
    source: fc.constant('handed' as const),
    ...{ agentId: agent, at, path: recorded, draftId: fc.nat(9).map((n) => `draft:m${n}`) },
  }),
  fc.record({
    source: fc.constant('handed' as const),
    ...{ agentId: agent, at, draftId: fc.nat(9).map((n) => `draft:m${n}`) },
    document: fc.record({
      mediaId: fc.constantFrom('1'.repeat(64), '2'.repeat(64)),
      name,
      size: fc.constant(3),
    }),
  }),
)
const list = fc.array(made, { maxLength: 30 })

test('each file comes out exactly once, and the same whatever the order of the records', () => {
  fc.assert(
    fc.property(
      list.chain((all) =>
        fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length })),
      ),
      ([all, shuffled]) => {
        const { files, outside } = filesOf(all, folders)
        expect(filesOf(shuffled, folders)).toEqual({ files, outside, more: false })
        const identity = (one: Made) => {
          if ('document' in one)
            return `${one.agentId}:${one.document.mediaId}:${one.document.name}`
          const own = ownPath(one.path, folders.get(one.agentId)!)
          return typeof own === 'string' ? null : `${one.agentId}/${own.path}`
        }
        const wanted = new Set(all.map(identity).filter((id) => id !== null))
        const got = files.map((file) =>
          file.target.kind === 'document'
            ? `${file.agentId}:${file.target.mediaId}:${file.name}`
            : `${file.agentId}/${file.target.path}`,
        )
        expect(got.toSorted()).toEqual([...wanted].toSorted())
        // One that was handed over is never told as merely written.
        for (const [index, file] of files.entries()) {
          const records = all.filter((one) => identity(one) === got[index])
          const handed = records.some((one) => one.source === 'handed')
          expect(file.source).toBe(handed ? 'handed' : 'written')
          expect(records.some((one) => one.source === file.source && one.at === file.at)).toBe(true)
        }
      },
    ),
    { numRuns: 300 },
  )
})

test('a path is always one inside its maker’s own folder, and never a secret one', () => {
  fc.assert(
    fc.property(list, (all) => {
      for (const { agentId, target } of filesOf(all, folders).files) {
        if (target.kind !== 'workspace') continue
        const parts = target.path.split('/')
        expect(target.path.startsWith('/')).toBe(false)
        expect(parts.some((part) => ['', '.', '..', '~'].includes(part))).toBe(false)
        expect(parts.some((part) => isBlockedEntry(part))).toBe(false)
        expect(parts.slice(0, -1)).not.toContain('.git')
        // Somebody recorded it, under the name of this agent and of a folder of this agent.
        const roots = ['', './', ...folders.get(agentId)!.map((root) => `${root}/`)]
        expect(
          all.some(
            (one) =>
              'path' in one &&
              one.agentId === agentId &&
              roots.some(
                (root) =>
                  one.path.startsWith(root) &&
                  one.path
                    .slice(root.length)
                    .split('/')
                    .filter((part) => part !== '.')
                    .join('/') === target.path,
              ),
          ),
        ).toBe(true)
      }
    }),
    { numRuns: 300 },
  )
})

test('where Score doesn’t know the folder, a full path is outside; a neighbour with a longer name is another folder', () => {
  expect(ownPath('/work/builder/a.md', [])).toBe('outside')
  expect(ownPath('/work/builder-two/a.md', ['/work/builder'])).toBe('outside')
  expect(ownPath('/work/builder/../designer/a.md', ['/work/builder'])).toBe('outside')
  expect(ownPath('site/../../designer/a.md', ['/work/builder'])).toBe('outside')
  expect(ownPath('site/../a.md', ['/work/builder'])).toEqual({ path: 'a.md' })
  expect(ownPath('/work/builder/.env', ['/work/builder'])).toBe('secret')
})

test('of a very long job the newest files are listed, and it says that there are more', () => {
  const many = Array.from({ length: JOB_FILES + 1 }, (_, index): Made => ({
    ...{ source: 'written', agentId: 'builder', path: `f${index}.md` },
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
  }))
  const { files, more } = filesOf(many, folders)
  expect([files.length, more, files[0]!.name]).toEqual([JOB_FILES, true, `f${JOB_FILES}.md`])
})

const what = fc.constantFrom('made' as const, 'changed' as const, 'removed' as const)
test('U22-k: a file of commands is listed as it was left; one that only passed through isn’t listed', () => {
  const step = fc.record({ name: fc.constantFrom('a.md', 'b.html'), what, tool: fc.boolean() })
  fc.assert(
    fc.property(fc.array(step, { maxLength: 8 }), (steps) => {
      const records = steps.map(({ name, what, tool }, index): Made => ({
        ...{ source: 'written', agentId: 'builder', path: `/work/builder/${name}` },
        at: `2026-12-23T08:00:0${index}.000Z`,
        ...(tool ? {} : { command: what }),
      }))
      const { files, outside } = filesOf(records, folders)
      expect(outside).toBe(0)
      for (const name of ['a.md', 'b.html']) {
        const own = steps.filter((one) => one.name === name)
        const file = files.find((one) => one.name === name)
        const [first, last] = [own[0], own.at(-1)]
        const byTool = own.some(({ tool }) => tool)
        const gone = last !== undefined && !last.tool && last.what === 'removed'
        if (!first || !last || (gone && !byTool && first.what === 'made')) {
          expect(file).toBeUndefined()
          continue
        }
        expect(file).toMatchObject({ fromCommand: !byTool, removed: gone })
      }
    }),
    { numRuns: 500 },
  )
})
