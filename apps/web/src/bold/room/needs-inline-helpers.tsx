import type { Approval, Message } from '@score/contract'
import { act } from '@testing-library/react'
import { useEffect, useState, type ReactNode } from 'react'
import { vi } from 'vitest'
import {
  agents,
  jsonResponse,
  makeExchange,
  makeJob,
  makeMessage,
  mockFetch,
  renderInRoom,
} from './room-test-utils.tsx'
import { NeedsCover, NeedsSlot, NeedsSlotsProvider, slotIds } from './needs-slots.tsx'
import { RoomMessageStream } from './RoomMessageStream.tsx'
import { RoomRequests } from './RoomRequests.tsx'

// One room with a waiting approval, drawn as LoadedTeamRoom draws it, and boxes for its cards (jsdom has no layout).

export const approval: Approval = {
  id: 'approval-1',
  origin: 'score-run',
  phase: 'human_pending',
  status: 'pending',
  actionable: true,
  linkedTo: null,
  agentId: 'builder',
  title: 'May I install a package?',
  command: 'npm install ws@8',
  cwd: '~/app',
  description: 'The websocket feed needs ws.',
  choices: ['once', 'deny'],
  createdAt: '2026-10-24T09:03:00.000Z',
  expiresAt: null,
  decision: null,
  delivery: 'none',
  blocking: null,
  refs: [],
}

export const jobs = [
  makeJob({ id: 'job-1', title: 'Activity feed', state: 'working' }),
  makeJob({ id: 'job-2', title: 'Release notes', state: 'working' }),
]
export const messages: Message[] = [
  makeMessage({ id: 'm-1', jobId: 'job-1', parts: [{ kind: 'text', text: 'First thing.' }] }),
  makeMessage({
    id: 'm-2',
    jobId: 'job-1',
    author: { kind: 'agent', agentId: 'builder' },
    createdAt: '2026-10-24T09:02:00.000Z',
    parts: [
      { kind: 'text', text: 'It needs ws@8.' },
      { kind: 'approval', approvalId: 'approval-1' },
    ],
  }),
  makeMessage({
    id: 'm-3',
    jobId: 'job-1',
    createdAt: '2026-10-24T09:04:00.000Z',
    parts: [{ kind: 'text', text: 'Third thing.' }],
  }),
  makeMessage({
    id: 'm-4',
    jobId: 'job-2',
    createdAt: '2026-10-24T09:05:00.000Z',
    parts: [{ kind: 'text', text: 'Notes thing.' }],
  }),
]

export function stub(
  options: {
    approvals?: Approval[]
    exchange?: boolean
    fenced?: boolean
    /** The chat's messages, where a test has its own. */
    messages?: Message[]
    /** What the server says to an answer. */
    decide?: (id: string, choice: string) => Response | Promise<Response>
  } = {},
) {
  const exchange = options.exchange ? makeExchange({ jobId: 'job-2' }) : null
  const fetchMock = mockFetch((url, init) => {
    const parsed = new URL(url, 'http://x')
    const decision = /^\/api\/approvals\/([^/]+)\/decision$/.exec(parsed.pathname)
    if (decision && options.decide)
      return options.decide(
        decision[1]!,
        (JSON.parse(String(init.body)) as { choice: string }).choice,
      )
    if (parsed.pathname === '/api/rooms/room-1/messages')
      return jsonResponse({
        asOfSeq: 1,
        items: options.messages ?? messages,
        nextCursor: null,
        jobId: null,
      })
    if (parsed.pathname === '/api/approvals')
      return jsonResponse({ asOfSeq: 1, items: options.approvals ?? [], nextCursor: null })
    if (parsed.pathname === '/api/orchestrations/fence')
      return jsonResponse({
        fenced: options.fenced ?? false,
        reason: options.fenced ? 'restore' : null,
        untrustedHistory: false,
        revision: 1,
        since: options.fenced ? '2026-10-24T09:00:00.000Z' : null,
        items: [],
        journal: { ok: true, entries: 0, bytes: 0, sizeAlarm: false },
      })
    if (parsed.pathname === '/api/tasks')
      return jsonResponse({
        asOfSeq: 1,
        columns: { planned: [], working: [], in_review: [], needs_you: [], done: [] },
      })
    if (parsed.pathname.startsWith('/api/jobs/') && exchange)
      return jsonResponse({
        asOfSeq: 1,
        items: parsed.pathname.includes('job-2') ? [exchange] : [],
      })
    if (parsed.pathname === '/api/rooms/room-1/pins')
      return jsonResponse({ items: [], revision: 0 })
    return jsonResponse({ asOfSeq: 1, items: [] })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

let coverSetter: (element: HTMLElement | null) => void = () => undefined
export const setCover = (element: HTMLElement | null) => act(() => coverSetter(element))

/** As BoldRoom draws it: the panel's own place for the cards is handed in from above the conversation. */
function Covered({ children }: { children: ReactNode }) {
  const [element, setElement] = useState<HTMLElement | null>(null)
  useEffect(() => {
    coverSetter = setElement
  }, [])
  return <NeedsCover element={element}>{children}</NeedsCover>
}

export function renderChat(line: ReactNode = null, shown: Message[] = messages) {
  return renderInRoom(
    <Covered>
      <NeedsSlotsProvider>
        {line}
        <RoomRequests
          roomId="room-1"
          jobs={jobs}
          agents={agents}
          selectedJob="all"
          messages={shown}
        />
        <div className="stream" id="bold-room-stream">
          <RoomMessageStream
            roomId="room-1"
            jobs={jobs}
            agents={agents}
            showDeleted={false}
            seek={null}
            onSeeked={() => undefined}
          />
        </div>
        {/* As LoadedTeamRoom draws it: the chip's row is under the conversation, not in it. */}
        <NeedsSlot id={slotIds.chip} className="bold-needs-chip-slot" />
      </NeedsSlotsProvider>
    </Covered>,
  )
}

export let viewBox = { top: 0, bottom: 400 }
export let cardBoxes: Record<string, { top: number; bottom: number }> = {}
export let scrollIntoView: ReturnType<typeof vi.fn>

/** Call in `beforeEach`: every card in view, until a test moves its box. */
export function layoutBoxes() {
  viewBox = { top: 0, bottom: 400 }
  cardBoxes = {}
  scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView as unknown as Element['scrollIntoView']
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const key = this.getAttribute('data-pin-key')
    const box = key
      ? (cardBoxes[key] ?? { top: 100, bottom: 200 })
      : this.id === 'bold-room-stream'
        ? viewBox
        : // Every button at one place: what comes always comes where another one just was.
          { top: 0, bottom: this.matches('button') ? 20 : 0 }
    return {
      ...box,
      left: 0,
      right: 100,
      width: 100,
      height: box.bottom - box.top,
      x: 0,
      y: box.top,
      toJSON: () => ({}),
    }
  })
}

export async function scrolled() {
  await act(async () => {
    document.getElementById('bold-room-stream')!.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
  })
}
