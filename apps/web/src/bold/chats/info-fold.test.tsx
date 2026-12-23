import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  makeExchange,
  makeJob,
  mockFetch,
  renderInRoom,
  room,
} from '../room/room-test-utils.tsx'
import { ChatInfo } from './ChatInfo.tsx'
import type { ChatResultsRead } from './chat-results-queries.ts'
import { FilesAndResults } from './FilesResults.tsx'
import { InfoSection } from './InfoSection.tsx'
import { resetInfoFolds } from './info-test-utils.ts'
import { TopicInfo } from './TopicInfo.tsx'

beforeEach(() => {
  resetInfoFolds()
  vi.stubGlobal(
    'fetch',
    mockFetch((url) =>
      url === '/api/jobs/job-1/exchanges'
        ? jsonResponse({ asOfSeq: 1, items: [makeExchange()] })
        : jsonResponse({ asOfSeq: 0, items: [] }),
    ),
  )
})

afterEach(() => {
  resetInfoFolds()
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const jobs = [
  makeJob({ id: 'job-default', title: 'Team room', isDefault: true }),
  makeJob({ id: 'job-1', title: 'Activity feed' }),
  makeJob({ id: 'job-2', title: 'Release notes', state: 'closed' }),
]

const nothing: ChatResultsRead = {
  ...{ jobs: [], pending: false, failed: false, error: null },
  ...{ more: false, loadingMore: false, loadMore: () => {}, retry: () => {} },
}

function toggle(name: RegExp | string) {
  return screen.getByRole('button', { name })
}

/** The Results tab's files (RT.U1-5): no fold any more, so a fold kept from before can't hide them. */
const filesShown = () => {
  const section = screen.getByTestId('files-results')
  expect(screen.queryByRole('button', { name: /Files and results/ })).toBeNull()
  return section.querySelector('.bold-chat-note') !== null && !section.querySelector('[hidden]')
}

test('defaults: This job open, Files and results without a fold; Members, Workspace and Past jobs folded, with summaries', () => {
  renderInRoom(
    <>
      <ChatInfo room={room} agents={agents} jobs={jobs} everyone />
      <FilesAndResults onFiles={() => undefined} jobId="job-1" agents={agents} chat={nothing} />
    </>,
    ['/b?job=job-1'],
  )
  expect(toggle(/This job/).getAttribute('aria-expanded')).toBe('true')
  expect(toggle(/This job/).textContent).toContain('▾')
  expect(filesShown()).toBe(true)
  const members = toggle(/Members/)
  expect(members.getAttribute('aria-expanded')).toBe('false')
  expect(members.textContent).toContain('▸')
  expect(members.textContent).toContain(`Members · ${room.members.length}`)
  expect(toggle(/Workspace/).textContent).toContain('· none')
  expect(toggle(/Past jobs/).textContent).toContain('· 1')
  // aria-controls points at the body, which is hidden while folded.
  const body = document.getElementById(members.getAttribute('aria-controls')!)!
  expect(body.hidden).toBe(true)
})

test('a toggle opens and folds its section, and the choice is remembered on this device', () => {
  const first = renderInRoom(<ChatInfo room={room} agents={agents} jobs={jobs} everyone />)
  const members = toggle(/Members/)
  fireEvent.click(members)
  expect(members.getAttribute('aria-expanded')).toBe('true')
  expect(document.getElementById(members.getAttribute('aria-controls')!)!.hidden).toBe(false)
  expect(window.localStorage.getItem('score.info-fold.members')).toBe('open')
  first.unmount()
  renderInRoom(<ChatInfo room={room} agents={agents} jobs={jobs} everyone />)
  expect(toggle(/Members/).getAttribute('aria-expanded')).toBe('true')
})

test('without storage the defaults apply and the toggle still works', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  try {
    renderInRoom(<ChatInfo room={room} agents={agents} jobs={jobs} everyone />)
    expect(toggle(/Members/).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle(/Members/))
    expect(toggle(/Members/).getAttribute('aria-expanded')).toBe('true')
  } finally {
    vi.restoreAllMocks()
  }
})

test('?work=results and the openTopics counter show their sections even when the person folded them', () => {
  window.localStorage.setItem('score.info-fold.files', 'folded')
  window.localStorage.setItem('score.info-fold.topics', 'folded')
  renderInRoom(
    <>
      <ChatInfo room={room} agents={agents} jobs={jobs} everyone openTopics={1} />
      <FilesAndResults onFiles={() => undefined} jobId="job-1" agents={agents} chat={nothing} />
    </>,
    ['/b?work=results'],
  )
  expect(filesShown()).toBe(true)
  expect(toggle(/Past jobs/).getAttribute('aria-expanded')).toBe('true')
})

test('a section that holds a decision opens when one arrives and shows a protected badge once folded again', () => {
  const view = render(
    <InfoSection kind="topic" headingId="h" title="This job" summary="Activity feed">
      body
    </InfoSection>,
  )
  fireEvent.click(toggle(/This job/))
  expect(toggle(/This job/).getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText('Needs you')).toBeNull()
  view.rerender(
    <InfoSection kind="topic" headingId="h" title="This job" summary="Activity feed" needsYou>
      body
    </InfoSection>,
  )
  expect(toggle(/This job/).getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(toggle(/This job/))
  const badge = screen.getByText('Needs you')
  expect(badge.getAttribute('data-protected')).toBe('inline-flex')
  expect(badge.className).toContain('bold-info-needs')
})

test('This job opens by itself for a paused exchange that needs the person, and stays reachable when folded', async () => {
  window.localStorage.setItem('score.info-fold.topic', 'folded')
  renderInRoom(<TopicInfo roomId="room-1" job={makeJob()} agents={agents} />)
  // The exchange arrives after the first render: the section opens.
  await waitFor(() => expect(toggle(/This job/).getAttribute('aria-expanded')).toBe('true'))
  const pill = screen.getByText('Needs you')
  expect(pill.getAttribute('data-protected')).toBe('inline')
  fireEvent.click(toggle(/This job/))
  const badge = document.querySelector('.bold-info-needs')
  expect(badge?.getAttribute('data-protected')).toBe('inline-flex')
})

test('an older chat’s waiting job opens Open jobs and is marked in its row (3.27.1 review, 3.28.0)', () => {
  const waiting = [
    ...jobs,
    makeJob({ id: 'job-3', title: 'Pricing page', state: 'waiting_on_you', needsYou: true }),
  ]
  renderInRoom(<ChatInfo room={room} agents={agents} jobs={waiting} everyone />, ['/b?job=job-1'])
  const open = toggle(/Open jobs/)
  expect(open.getAttribute('aria-expanded')).toBe('true')
  const row = screen.getByRole('link', { name: /Pricing page/ })
  const mark = row.querySelector('.bold-info-needs')
  expect(mark?.textContent).toBe('Needs you')
  expect(mark?.getAttribute('data-protected')).not.toBeNull()
  // Folded again by the person, the heading keeps saying so.
  fireEvent.click(open)
  expect(open.getAttribute('aria-expanded')).toBe('false')
  expect(open.closest('.bold-info-head')?.querySelector('.bold-info-needs')).not.toBeNull()
})
