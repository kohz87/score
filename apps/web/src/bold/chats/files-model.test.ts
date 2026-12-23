import type { JobResults } from '@score/contract'
import { expect, test } from 'vitest'
import { dropFile, fileRows, viewerClosedSearch, viewerLink } from './files-model.ts'
import { isViewerWork } from './panel-model.ts'

const at = (minute: number) => `2026-10-24T10:${String(minute).padStart(2, '0')}:00.000Z`
const name = (id: string) => `${id}’s screen`

const results: JobResults = {
  asOfSeq: 5,
  items: [
    {
      kind: 'change',
      id: 'change:a',
      title: 'A',
      authors: ['builder'],
      state: 'working',
      whatChanged: [],
      files: [{ path: 'api/events.py', added: 1, removed: 0, by: ['builder'] }],
      at: at(1),
    },
    {
      kind: 'change',
      id: 'change:b',
      title: 'B',
      authors: ['reviewer'],
      state: 'working',
      whatChanged: [],
      files: [{ path: 'api/events.py', added: 0, removed: 1, by: ['reviewer'] }],
      at: at(5),
    },
    {
      kind: 'preview',
      id: 'preview:1',
      agentId: 'builder',
      url: 'http://localhost:5173/feed',
      title: null,
      imageUrl: null,
      live: true,
      at: at(3),
    },
  ],
  screens: [
    {
      agentId: 'builder',
      seq: 2,
      surface: 'terminal',
      caption: 'Ran tests',
      live: false,
      at: at(4),
    },
  ],
}

test('rows are files, drafts, screens and links, newest first, one row per file', () => {
  const rows = fileRows(results, name)
  expect(rows.map((row) => [row.kind, row.name, row.tab])).toEqual([
    ['file', 'events.py', 'code'],
    ['screen', 'builder’s screen', 'screen'],
    ['link', 'localhost:5173', 'screen'],
  ])
  expect(rows[0]).toMatchObject({ file: 'api/events.py', by: ['builder', 'reviewer'], at: at(5) })
})

test('a page handed over comes first, however old it is', () => {
  const page = (id: string, title: string, minute: number): JobResults['items'][number] => ({
    ...{ kind: 'draft', id, title, agentId: 'builder', at: at(minute) },
    target: { kind: 'document', mediaId: id },
  })
  const rows = fileRows(
    { ...results, items: [...results.items, page('d1', 'costs.html', 0), page('d2', 'a.csv', 9)] },
    name,
  )
  expect(rows.map((row) => [row.kind, row.name]).slice(0, 3)).toEqual([
    ['page', 'costs.html'],
    ['draft', 'a.csv'],
    ['file', 'events.py'],
  ])
})

test('no results is no rows', () => {
  expect(fileRows(undefined, name)).toEqual([])
})

test('the viewer address keeps the rest of the address and the close drops only the viewer', () => {
  expect(viewerLink('?room=r1&job=old&file=x', 'job-1', 'draft')).toBe(
    '/b?room=r1&job=job-1&work=draft',
  )
  expect(viewerLink('?with=builder', 'chat-1', 'code', 'api/a.py')).toBe(
    '/b?with=builder&job=chat-1&work=code&file=api%2Fa.py',
  )
  expect(
    viewerClosedSearch(new URLSearchParams('room=r1&job=job-1&work=code&file=a')).toString(),
  ).toBe('room=r1&job=job-1')
})

test('an address that goes to another job takes no open file along, and keeps every other view', () => {
  const after = (search: string) => {
    const params = new URLSearchParams(search)
    dropFile(params)
    return params.toString()
  }
  expect(after('job=b&work=draft&file=draft:1')).toBe('job=b')
  expect(after('job=b&work=graph')).toBe('job=b&work=graph')
})

// Bug 295 (RT.U1-12): with two agents' screens every row opened the first one.
test('a screen row and a link row name their agent', () => {
  for (const kind of ['screen', 'link'])
    expect(fileRows(results, name).find((row) => row.kind === kind)?.file).toBe('builder')
})

test('only the Workbench addresses open a file', () => {
  for (const work of ['workbench', 'code', 'screen', 'draft']) expect(isViewerWork(work)).toBe(true)
  for (const work of ['graph', 'results', null, 'other']) expect(isViewerWork(work)).toBe(false)
})

test('a draft row names its draft, so the viewer opens that one', () => {
  const id = 'draft:m1:media-2'
  const target = { kind: 'document' as const, mediaId: 'media-2' }
  const row = fileRows(
    {
      asOfSeq: 1,
      items: [{ kind: 'draft', id, agentId: 'builder', title: 'b.md', target, at: at(1) }],
      screens: [],
    },
    name,
  )[0]!
  expect(row.file).toBe(id)
  expect(viewerLink('', 'job-1', row.tab, row.file)).toContain(`file=${encodeURIComponent(id)}`)
})
