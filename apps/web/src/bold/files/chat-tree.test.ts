import type { ChatFile, ChatResultsJob, StreamEvent } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { TreeItem } from '../../components/file-tree/tree-model.ts'
import { changesResults, jobsOnce } from '../chats/chat-results-queries.ts'
import { isViewerWork } from '../chats/panel-model.ts'
import { madeFileLink, typedLink, typedTarget } from '../chats/files-model.ts'
import { chatRowId, chatTree, factKey, type FileFact } from './chat-tree.ts'

const at = '2026-12-23T08:00:00.000Z'
const written = (path: string, agentId = 'builder'): ChatFile => ({
  ...{ key: `file:${agentId}/${path}`, source: 'written', agentId, draftId: null, size: null, at },
  ...{ fromCommand: false, removed: false },
  name: path.slice(path.lastIndexOf('/') + 1),
  target: { kind: 'workspace', path },
})
const upload = (name: string, mediaId: string): ChatFile => ({
  ...{ key: `document:builder:${mediaId}:${name}`, source: 'handed', agentId: 'builder', at },
  ...{ fromCommand: false, removed: false },
  ...{ name, draftId: `draft:m:${mediaId}`, size: 10, target: { kind: 'document', mediaId } },
})
const job = (
  jobId: string,
  files: ChatFile[],
  rest: Partial<ChatResultsJob> = {},
): ChatResultsJob => ({
  ...{ jobId, title: jobId, isDefault: false, at, files, pages: [], more: false, outside: 0 },
  ...{ cut: false, morePages: false },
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

test('a page typed into the chat reads the results again once its message is whole; other words don’t', () => {
  const told = (type: string, text: string, roomId = 'room') =>
    changesResults(
      { type, data: { roomId, parts: [{ kind: 'text', text }] } } as unknown as StreamEvent,
      ...(['room', new Set<string>()] as const),
    )
  const page = '```html\n<p>\n```'
  for (const type of ['message.completed', 'message.updated']) {
    expect(told(type, page)).toBe(true)
    expect(told(type, page, 'other')).toBe(false)
    expect(told(type, '```js\none()\n```')).toBe(false)
    expect(told(type, 'words about html')).toBe(false)
  }
})

test('the address of a page in a message leads back to that message and block, whatever its id', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), fc.integer({ min: 1, max: 99_999 }), (id, block) => {
      const params = new URLSearchParams(typedLink('?room=r&job=j&of=x', id, block).slice(3))
      expect(typedTarget(params.get('file'))).toEqual({ messageId: id, block })
      expect([params.get('room'), params.get('job'), params.get('of')]).toEqual(['r', 'j', null])
      expect(isViewerWork(params.get('work'))).toBe(true)
    }),
  )
  for (const wrong of [null, '', 'm1', 'm1/', 'm1/0', '/1', 'm1/x', 'm1/1x'])
    expect(typedTarget(wrong)).toBeNull()
})
