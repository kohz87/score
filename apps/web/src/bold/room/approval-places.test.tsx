import { OUTSIDE_READ, type Approval } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApprovalCard } from '../../routes/chat/ApprovalCard.tsx'
import { mailRequest, NAMES, namesIn } from '../../routes/chat/mail-request-helpers.tsx'
import { layoutBoxes, renderChat, stub } from './needs-inline-helpers.tsx'
import { disposeRoomTest, jsonResponse, renderInRoom } from './room-test-utils.tsx'

// Every place of the page where a connector's call can be allowed shows the subject and the sender that are stored with it, and
// its yes says which calls it showed (decision 228, R3-31s). The server takes none without that: `asks-places.test.ts`. The
// panel of a task and the card beside a screen are in `BoldTasks-details.test.tsx` and `BoldScreen-approvals.test.tsx`.

let skipped = 0
beforeEach(() => {
  layoutBoxes()
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + skipped)
})
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const SRC = join(import.meta.dirname, '../..')
const filesWith = (words: RegExp) =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|-helpers\./.test(file))
    .filter((file) => words.test(readFileSync(join(SRC, file), 'utf8')))
    .sort()

test('there is one way out for an answer, and only these places use it; no key goes past them', () => {
  expect(filesWith(/approvals\/\$\{[^}]+\}\/decision/)).toEqual(['routes/chat/approval-answers.ts'])
  expect(filesWith(/\bsendAnswer\(/)).toEqual([
    'bold/room/use-request-queue.ts',
    'routes/chat/ApprovalCard.tsx',
    'routes/chat/approval-answers.ts',
  ])
  // The panel of a task, and the card in a chat.
  expect(filesWith(/\buseApprovalDecision\(/)).toEqual([
    ...['bold/BoldTasksNeeds.tsx', 'routes/chat/ApprovalCard.tsx'],
  ])
  // The card beside a screen, and that of a room, which is also the one under the bell.
  expect(filesWith(/\buseRequestQueue\(/)).toEqual([
    'bold/BoldScreenApproval.tsx',
    'bold/room/ApprovalRequests.tsx',
    'bold/room/use-request-queue.ts',
  ])
  expect(filesWith(/<RoomApprovals\b/)).toEqual([
    ...['bold/needs/BoldNeedsYou.tsx', 'bold/room/RoomRequests.tsx'],
  ])
})

const allowed = (item: Approval): Approval => ({
  ...item,
  ...{ phase: 'decided', status: 'approved', actionable: false, delivery: 'applied' },
  decision: { choice: 'once', by: 'you', at: '2026-10-24T09:20:00.000Z' },
})
function answering(items: Approval[]) {
  const fetchMock = stub({
    ...{ approvals: items, messages: [] },
    decide: (id) => jsonResponse(allowed(items.find((item) => item.id === id)!)),
  })
  return () =>
    fetchMock.mock.calls.flatMap(([url, init]) =>
      String(url).endsWith('/decision') ? [JSON.parse(String(init?.body)) as unknown] : [],
    )
}
const card = () => document.querySelector<HTMLElement>('article[data-pin-key^="approval:"]')!
const press = (name: string) => {
  skipped += 1000
  fireEvent.click(within(card()).getByRole('button', { name }))
}

test('in the messages of a chat', async () => {
  const sent = answering([mailRequest(1)])
  renderInRoom(<ApprovalCard approvalId="mail-1" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(namesIn(document)).toEqual(NAMES(1))
  await waitFor(() => expect(sent()).toEqual([{ choice: 'once', ticked: [1] }]))
})

test('on the card of a chat, for this once and for the job', async () => {
  for (const [name, choice] of [
    ['Approve', 'once'],
    ['Always for this job', 'session'],
  ] as const) {
    const sent = answering([mailRequest(1)])
    renderChat(null, [])
    await waitFor(() => expect(card()).not.toBeNull())
    expect(namesIn(card())).toEqual(NAMES(1))
    press(name)
    await waitFor(() => expect(sent()).toEqual([{ choice, ticked: [1] }]))
    disposeRoomTest()
  }
})

test('the list behind the card offers no yes, for it has no room for the names', async () => {
  const sent = answering([mailRequest(1), mailRequest(2)])
  renderChat(null, [])
  await waitFor(() => expect(card()).not.toBeNull())
  press('1 more')
  const rows = within(screen.getByRole('list', { name: 'Other requests' }))
  expect(rows.queryByRole('button', { name: /^Allow / })).toBeNull()
  fireEvent.click(rows.getByRole('button', { name: /^Read and allow / }))
  expect(namesIn(card())).toEqual(NAMES(2))
  expect(sent()).toEqual([])
})

test('“Allow all” shows the names of every call, what goes out and whose words they are, and allows exactly those', async () => {
  const unknown = mailRequest(3)
  // Nobody looked this one up: its call is all there is.
  Object.assign(unknown.list!.calls[0]!, { names: [], args: [{ name: 'threadId', value: '19b3' }] })
  const sent = answering([mailRequest(1), mailRequest(2), unknown])
  renderChat(null, [])
  await waitFor(() => expect(card()).not.toBeNull())
  press('Allow all 3…')
  const list = within(card()).getByRole('list', { name: 'What you would allow' })
  const items = [...list.querySelectorAll('li')]
  expect(items.map(namesIn)).toEqual([NAMES(1), NAMES(2), []])
  items.forEach((item, at) => expect(item.textContent).toContain(`"19b${at + 1}"`))
  expect(items[0]!.textContent).toContain('The names are what Gmail told the agent.')
  expect(items[2]!.textContent).not.toContain('Nothing goes with it')
  expect(sent()).toEqual([])
  press('Allow these 3')
  await waitFor(() =>
    expect(sent()).toEqual(Array.from({ length: 3 }, () => ({ choice: 'once', ticked: [1] }))),
  )
})

test('that words from outside had reached the work stands beside the names, on the card and in “Allow all”', async () => {
  const marked = (n: number) => {
    const plain = mailRequest(n)
    return { ...plain, description: `${plain.description}\n${OUTSIDE_READ}` }
  }
  const sent = answering([marked(1), mailRequest(2), marked(3)])
  renderChat(null, [])
  await waitFor(() => expect(card()).not.toBeNull())
  expect(namesIn(card())).toEqual(NAMES(1))
  expect(card().textContent).toContain(OUTSIDE_READ)
  // What the card says in its own way isn't said again because of it.
  expect(card().textContent).not.toContain('asks first')
  press('Allow all 3…')
  const list = within(card()).getByRole('list', { name: 'What you would allow' })
  const items = [...list.querySelectorAll('li')]
  expect(items.map((item) => item.textContent!.includes(OUTSIDE_READ))).toEqual([true, false, true])
  expect(items.map(namesIn)).toEqual([NAMES(1), NAMES(2), NAMES(3)])
  expect(sent()).toEqual([])
})
