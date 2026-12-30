import type { ChatFile, JobResults } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  FILE_ROWS_SHOWN,
  agentFile,
  agentFileLink,
  dropFile,
  fileRows,
  isPage,
  madeFileLink,
  restLabel,
  screenNameOf,
  resultFiles,
  viewerClosedSearch,
  viewerLink,
} from './files-model.ts'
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

test('a coding agent has a screen only when it looked at a page; its commands and files are no screen', () => {
  const agents = [{ id: 'builder', name: 'builder', runtime: 'codex' as const }]
  const kinds = (surface: 'terminal' | 'editor' | 'browser', runtime?: 'hermes') => {
    const screens = [{ ...results.screens[0]!, surface }]
    const team = runtime ? [{ ...agents[0]!, runtime }] : agents
    return fileRows({ ...results, screens }, screenNameOf(team)).map(({ kind }) => kind)
  }
  expect(kinds('terminal')).not.toContain('screen')
  expect(kinds('editor')).not.toContain('screen')
  expect(kinds('browser')).toContain('screen')
  expect(kinds('terminal', 'hermes')).toContain('screen')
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

const made = (path: string, change: Partial<ChatFile> = {}): ChatFile => ({
  ...{ key: `file:builder/${path}`, source: 'written', agentId: 'builder', draftId: null },
  ...{ name: path.split('/').at(-1)!, target: { kind: 'workspace', path }, size: null, at: at(1) },
  ...{ fromCommand: true, removed: false, ...change },
})

test('U22-l: of many files of a command Results lists the few a person would open, and counts the rest', () => {
  const build = [
    ...['dist/deep/other.html', 'dist/index.html', 'README.md'].map((path) => made(path)),
    ...Array.from({ length: 38 }, (_, index) => made(`dist/${index}.js`)),
  ]
  const { files, rest } = resultFiles(build)
  expect(files.map(({ name }) => name).sort()).toEqual(['README.md', 'index.html', 'other.html'])
  expect(isPage(files[0]!)).toBe(true)
  expect(restLabel(rest, files.length > 0)).toBe('38 more files')
  expect([restLabel(1, true), restLabel(12, false)]).toEqual(['1 more file', '12 files'])

  const file = fc.record({
    name: fc.constantFrom('a.html', 'b.js', 'c.md', 'd.map', 'e'),
    fromCommand: fc.boolean(),
    removed: fc.boolean(),
  })
  fc.assert(
    fc.property(fc.array(file, { maxLength: 30 }), (some) => {
      const all = some.map(({ name, ...rest }, index) => made(`${index}/${name}`, rest))
      const shown = resultFiles(all)
      const there = all.filter(({ removed }) => !removed)
      // Nothing is lost, nothing is there twice, what is gone isn't told as a result.
      expect(shown.files.length + shown.rest).toBe(there.length)
      expect(new Set(shown.files).size).toBe(shown.files.length)
      expect(shown.files.every((one) => there.includes(one))).toBe(true)
      // What tools wrote is always listed; what commands made, never more than a handful.
      expect(shown.files.filter((one) => !one.fromCommand)).toHaveLength(
        there.filter((one) => !one.fromCommand).length,
      )
      expect(shown.files.filter((one) => one.fromCommand).length).toBeLessThanOrEqual(
        FILE_ROWS_SHOWN,
      )
    }),
  )
})

test('RF-5: a file of another folder than the agent’s own is named with it, and read back so', () => {
  const folder = 'a'.repeat(64)
  for (const at of [undefined, folder, 'of:6f0c-1']) {
    const target = { agentId: 'coder', path: 'src/a@b.html', ...(at ? { folder: at } : {}) }
    const params = new URLSearchParams(agentFileLink('?job=j', target).split('?')[1])
    expect(agentFile(params.get('file'))).toEqual(target)
  }
  const file = {
    agentId: 'coder',
    draftId: null,
    target: { kind: 'workspace', path: 'a.md', folder },
  }
  const link = madeFileLink('', 'j', file as ChatFile, 'j')
  expect(agentFile(new URLSearchParams(link.split('?')[1]).get('file'))?.folder).toBe(folder)
})
