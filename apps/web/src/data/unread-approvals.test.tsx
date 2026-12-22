import { NowSnapshotSchema, type Approval } from '@score/contract'
import { act, cleanup, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { delta, hello, MockEventSource, setup } from './stream-helpers.ts'
import {
  clearUnreadApprovals,
  readApprovalsPage,
  useUnreadApprovals,
  withReadable,
} from './unread-approvals.ts'

// The review of RT.R3-1, finding 6: one approval this tab couldn't read took every other one with it.

afterEach(() => {
  cleanup()
  act(clearUnreadApprovals)
})

const approval = (id: string, change: Record<string, unknown> = {}): Approval =>
  ({
    id,
    origin: 'gateway',
    phase: 'human_pending',
    status: 'pending',
    actionable: true,
    linkedTo: null,
    agentId: 'builder',
    title: 'Run a build',
    command: 'pnpm build',
    cwd: null,
    description: 'Runs a build',
    choices: ['once', 'deny'],
    createdAt: '2026-12-23T10:00:00.000Z',
    expiresAt: null,
    decision: null,
    delivery: 'none',
    blocking: null,
    refs: [],
    ...change,
  }) as Approval
const page = (items: unknown[]) => ({ asOfSeq: 7, items, nextCursor: null })

function Count() {
  return <output>{useUnreadApprovals()}</output>
}
const count = () => Number(screen.getByRole('status').textContent)

test('approvals this tab can’t read are skipped and counted, and all others stay, in order (property-tested)', () => {
  render(<Count />)
  const kind = fc.constantFrom('good', 'new origin', 'new status', 'new and over', 'broken')
  fc.assert(
    fc.property(fc.array(kind, { maxLength: 12 }), (kinds) => {
      act(clearUnreadApprovals)
      const items = kinds.map((name, n) =>
        approval(
          `a-${n}`,
          {
            good: {},
            'new origin': { origin: 'later' },
            'new status': { status: 'held' },
            'new and over': { origin: 'later', status: 'denied' },
            broken: { command: undefined },
          }[name],
        ),
      )
      let read: ReturnType<typeof readApprovalsPage> | undefined
      act(() => {
        read = readApprovalsPage(page(items))
      })
      expect(read).toEqual(page(items.filter((_, n) => kinds[n] === 'good')))
      expect(count()).toBe(
        kinds.filter((name) => name !== 'good' && name !== 'new and over').length,
      )
    }),
    { numRuns: 60 },
  )
})

test('one that is over, or can be read after all, is no longer counted', () => {
  render(<Count />)
  const read = (...items: unknown[]) => act(() => void readApprovalsPage(page(items)))
  read(approval('a', { origin: 'later' }), approval('b', { origin: 'later' }))
  expect(count()).toBe(2)
  read(approval('a', { origin: 'later', status: 'expired' }))
  expect(count()).toBe(1)
  read(approval('b'))
  expect(count()).toBe(0)
})

test('an answer that isn’t a page still fails', () => {
  for (const value of [null, {}, { items: [] }, { ...page([]), items: 'x' }])
    expect(() => readApprovalsPage(value)).toThrow()
})

test('Now is read without the approval it can’t show', () => {
  render(<Count />)
  const now = {
    asOfSeq: 1,
    now: '2026-12-23T10:00:00.000Z',
    paused: false,
    headline: { working: 0, needsYou: 1, text: '' },
    lanes: [],
    handoffs: [],
    focusApproval: approval('a', { origin: 'later' }),
    thread: null,
    madeToday: [],
  }
  expect(NowSnapshotSchema.shape.focusApproval.safeParse(now.focusApproval).success).toBe(false)
  let read: unknown
  act(() => {
    read = withReadable(now, 'focusApproval')
  })
  expect(read).toEqual({ ...now, focusApproval: null })
  expect(count()).toBe(1)
  const good = { ...now, focusApproval: approval('b') }
  expect(withReadable(good, 'focusApproval')).toBe(good)
})

test('a stream event with one is counted, moves the cursor and stops no later event', () => {
  render(<Count />)
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { client, source } = setup()
  const seen: number[] = []
  client.subscribe((event) => seen.push(event.seq))
  hello(source)
  const frame = (seq: number, id: string, data: unknown) =>
    act(() =>
      source.frame(
        { seq, ts: '2026-12-23T10:00:00.000Z', type: 'approval.requested', data },
        'approval.requested',
        id,
      ),
    )
  delta(source, 4)
  frame(5, '5', approval('a', { origin: 'later' }))
  expect(count()).toBe(1)
  // Its durable id isn't its number: not a frame to trust, as before.
  frame(9, '8', approval('b', { origin: 'later' }))
  expect(count()).toBe(1)
  source.error()
  vi.advanceTimersByTime(1000)
  expect(MockEventSource.instances.at(-1)!.url).toContain('since=5&')
  hello(MockEventSource.instances.at(-1)!)
  delta(MockEventSource.instances.at(-1)!, 6)
  expect(seen).toEqual([4, 6])
})
