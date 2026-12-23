import type { ChatFile, ChatResultsJob, WorkspaceEntry } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { ChatResultsRead } from '../chats/chat-results-queries.ts'
import { FilesAndResults } from '../chats/FilesResults.tsx'
import { agents, disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx' // prettier-ignore
import { FilesTab } from './FilesTab.tsx'
import { useFilesPlace } from './files-state.ts'
import { holds } from './OtherFolders.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const at = '2026-12-23T08:00:00.000Z'
const read = (jobs: ChatResultsJob[]): ChatResultsRead => ({
  ...{ jobs, pending: false, failed: false, error: null },
  ...{ more: false, loadingMore: false, loadMore: () => {}, retry: () => {} },
})
const entry = (name: string, change: Partial<WorkspaceEntry> = {}): WorkspaceEntry =>
  ({ name, kind: 'file', size: 1, mtime: at, hidden: false, ...change }) as WorkspaceEntry
const member = agents[0]!

function Files({ jobs }: { jobs: ChatResultsJob[] }) {
  const place = useFilesPlace('one')
  return (
    <FilesTab
      {...{ results: read(jobs), jobId: null, agents, members: [member], place }}
      {...{ visible: true, open: false }}
    />
  )
}
const folder = (entries: WorkspaceEntry[]) =>
  vi.stubGlobal(
    'fetch',
    mockFetch((url) =>
      url.includes('/workspace/tree') ? jsonResponse({ entries }) : jsonResponse({ items: [] }),
    ),
  )

test('NEW U1-22a: a chat that made nothing says what the agent’s folder holds, and one press shows it', async () => {
  folder([entry('a.md'), entry('b.html'), entry('c.csv'), entry('.secret', { hidden: true })])
  renderInRoom(<Files jobs={[]} />)
  expect(screen.getByText('Nothing made in this chat yet.')).toBeTruthy()
  expect(await screen.findByText(/’s folder has 3 files\.$/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^Open .*’s folder$/ }))
  expect(await screen.findByText('b.html')).toBeTruthy()
  expect((screen.getByLabelText('Whose files') as HTMLSelectElement).value).toBe(
    `agent:${member.id}`,
  )
})

test('an empty folder is not offered', async () => {
  folder([])
  renderInRoom(<Files jobs={[]} />)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: /’s folder$/ })).toBeNull()
  expect(holds([entry('.x', { hidden: true })])).toBeNull()
  expect(holds([entry('a'), entry('b', { kind: 'dir' })])).toBe('1 file and 1 folder')
})

test('what a command made is in Files and in Results; of very many, Results leads to Files', () => {
  folder([])
  const made = (path: string): ChatFile => ({
    ...{ key: `file:${member.id}/${path}`, source: 'written', agentId: member.id, name: path },
    ...{ target: { kind: 'workspace', path }, draftId: null, size: null, at },
    ...{ fromCommand: true, removed: false },
  })
  const job: ChatResultsJob = {
    ...{ jobId: 'job-1', title: 'A page', isDefault: true, at, pages: [], more: false },
    ...{ outside: 0, cut: true, morePages: false },
    files: [made('index.html'), ...Array.from({ length: 38 }, (_, index) => made(`${index}.js`))],
  }
  const view = renderInRoom(<Files jobs={[job]} />)
  expect(screen.getByText('index.html')).toBeTruthy()
  expect(screen.getByText(/There may be more files/)).toBeTruthy()
  view.unmount()

  const onFiles = vi.fn()
  renderInRoom(<FilesAndResults {...{ jobId: 'job-1', agents, onFiles }} chat={read([job])} />, [
    '/b?job=job-1',
  ])
  expect(screen.getByText('index.html')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '38 more files' }))
  expect(onFiles).toHaveBeenCalledTimes(1)
})

test('when older pages of a job aren’t listed, Results says so, for this job and an earlier one (RT.U1-24f)', () => {
  folder([])
  const job = (jobId: string, morePages: boolean): ChatResultsJob => ({
    ...{ jobId, title: jobId, isDefault: false, at, files: [], pages: [], more: false },
    ...{ outside: 0, cut: false, morePages },
  })
  const said = 'There may be older pages in the messages of this job.'
  const show = (jobs: ChatResultsJob[]) =>
    renderInRoom(
      <FilesAndResults {...{ jobId: 'here', agents, onFiles: vi.fn() }} chat={read(jobs)} />,
    )
  const one = show([job('here', true), job('before', true)])
  expect(screen.getAllByText(said)).toHaveLength(2)
  expect(screen.queryByText(/Nothing made/)).toBeNull()
  one.unmount()
  show([job('here', false)])
  expect(screen.queryByText(said)).toBeNull()
})

test('NEW U1-23b: whose files these are is said once, and where a row lies only when it lies in a folder', async () => {
  folder([])
  const made = (path: string): ChatFile => ({
    ...{ key: `file:${member.id}/${path}`, source: 'written', agentId: member.id, name: path },
    ...{ target: { kind: 'workspace', path }, draftId: null, size: null, at },
    ...{ fromCommand: false, removed: false },
  })
  const job: ChatResultsJob = {
    ...{ jobId: 'one', title: 'A small site', isDefault: false, at, more: false, outside: 0 },
    ...{ files: [made('index.html')], pages: [], cut: false, morePages: false },
  }
  renderInRoom(<Files jobs={[job]} />)
  expect(screen.getAllByText('This chat')).toHaveLength(1)
  expect(screen.queryByRole('navigation', { name: 'Location' })).toBeNull()
  fireEvent.click(screen.getByRole('treeitem', { name: /index\.html/ }))
  const place = await screen.findByRole('navigation', { name: 'Location' })
  expect(place.textContent).toBe('A small siteindex.html')
})
