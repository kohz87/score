import type { ChatFile, ChatResultsJob, StreamEvent } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { TreeItem } from '../../components/file-tree/tree-model.ts'
import { changesResults, jobsOnce } from '../chats/chat-results-queries.ts'
import { madeFileLink } from '../chats/files-model.ts'
import { chatRowId, chatTree, factKey, type FileFact } from './chat-tree.ts'

const at = '2026-12-23T08:00:00.000Z'
const written = (path: string, agentId = 'builder'): ChatFile => ({
  ...{ key: `file:${agentId}/${path}`, source: 'written', agentId, draftId: null, size: null, at },
  name: path.slice(path.lastIndexOf('/') + 1),
  target: { kind: 'workspace', path },
})
const upload = (name: string, mediaId: string): ChatFile => ({
  ...{ key: `document:builder:${mediaId}:${name}`, source: 'handed', agentId: 'builder', at },
  ...{ name, draftId: `draft:m:${mediaId}`, size: 10, target: { kind: 'document', mediaId } },
})
const job = (jobId: string, files: ChatFile[], rest: Partial<ChatResultsJob> = {}) => ({
  ...{ jobId, title: jobId, isDefault: false, at, files, more: false, outside: 0 },
  ...rest,
})
const leaves = (items: readonly TreeItem[]): TreeItem[] =>
  items.flatMap((item) => (item.kind === 'folder' ? leaves(item.children!) : [item]))
const options = { inView: null, nameOf: (id: string) => id, facts: new Map() }

test('every file of the chat is one row of its own job, also when two have one name', () => {
  const file = fc.oneof(
    fc
      .record({
        path: fc.constantFrom('a.md', 'site/a.md', 'site/b/c.md'),
        who: fc.constantFrom('builder', 'designer'),
      })
      .map(({ path, who }) => written(path, who)),
    fc
      .tuple(fc.constantFrom('a.md', 'x/y.md'), fc.constantFrom('1', '2'))
      .map(([name, id]) => upload(name, id)),
  )
  const files = fc.uniqueArray(file, { selector: (one) => one.key, maxLength: 8 })
  fc.assert(
    fc.property(fc.array(files, { maxLength: 4 }), (lists) => {
      const jobs = lists.map((list, index) => job(`job-${index}`, list))
      const tree = chatTree(jobs, options)
      expect(
        tree.map((folder) =>
          leaves(folder.children!)
            .map((one) => one.id)
            .toSorted(),
        ),
      ).toEqual(jobs.map((one) => one.files.map((made) => chatRowId(one.jobId, made)).toSorted()))
    }),
  )
})

test('the job in view is open, else the newest; what isn’t listed is said; a file that is gone too', () => {
  const jobs = [
    job('new', [written('a.md')], { outside: 1, more: true }),
    job('old', [written('b.md')]),
  ]
  expect(chatTree(jobs, options).map((one) => one.open)).toEqual([true, false])
  expect(chatTree(jobs, { ...options, inView: 'old' }).map((one) => one.open)).toEqual([
    false,
    true,
  ])
  const facts = new Map<string, FileFact>([
    [factKey('builder', 'a.md'), 'gone'],
    [factKey('builder', 'b.md'), { size: 7 }],
  ])
  const [first, second] = chatTree(jobs, { ...options, facts })
  expect(first!.notes).toEqual([
    'Older files of this job aren’t listed.',
    '1 file outside the agent’s own folder isn’t listed.',
  ])
  expect(first!.children![0]).toMatchObject({ name: 'a.md', gone: true })
  expect(second!.children![0]).toMatchObject({ name: 'b.md', size: 7 })
})

test('of two pages that moved between their reads each job is there once, as the newer read has it', () => {
  const page = (asOfSeq: number, jobs: ChatResultsJob[]) => ({ asOfSeq, jobs })
  const moved = job('b', [written('b.md'), written('c.md')], { at: '2026-12-23T09:00:00.000Z' })
  expect(
    jobsOnce([
      page(5, [moved, job('a', [])]),
      page(3, [job('b', [written('b.md')]), job('0', [])]),
    ]),
  ).toEqual([moved, job('a', []), job('0', [])])
  expect(jobsOnce([page(3, [job('b', [])]), page(5, [moved])])).toEqual([moved])
})

test('only what an agent can have made asks for a new read, and only of this chat', () => {
  const event = (type: string, data: object) => ({ type, data }) as unknown as StreamEvent
  const mine = new Set(['builder'])
  const asks = (type: string, data: object) => changesResults(event(type, data), 'team', mine)
  expect(asks('job.upserted', { roomId: 'team' })).toBe(true)
  expect(asks('job.upserted', { roomId: 'other' })).toBe(false)
  expect(asks('watch.frame', { agentId: 'builder' })).toBe(true)
  expect(asks('watch.frame', { agentId: 'designer' })).toBe(false)
  expect(asks('message.delta', { roomId: 'team' })).toBe(false)
})

test('a file of another job opens without moving the chat to that job', () => {
  const link = (jobId: string, file: ChatFile) =>
    Object.fromEntries(
      new URL(madeFileLink('?job=now&agent=x', jobId, file, 'now'), 'http://x').searchParams,
    )
  expect(link('old', upload('a.md', '1'))).toMatchObject({ job: 'now', of: 'old' })
  expect(link('now', upload('a.md', '1'))).not.toHaveProperty('of')
  expect(link('old', written('site/a.md'))).toMatchObject({ job: 'now' })
})
