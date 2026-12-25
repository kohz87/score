import type { Approval, Job, Message } from '@score/contract'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import {
  approval,
  builder,
  frames,
  markers,
  renderScreen,
  ScreenRoot,
} from './BoldScreen-helpers.tsx'
import { BoldScreenView } from './BoldScreen.tsx'
import { mailRequest, NAMES, namesIn } from '../routes/chat/mail-request-helpers.tsx'

test('shows the plain-step log, live screen, markers and the protected approval bar', () => {
  renderScreen()
  expect(screen.getByRole('heading', { name: 'builder’s desktop' })).toBeDefined()
  const log = screen.getByRole('region', { name: 'What builder did' })
  expect(within(log).getByRole('button', { name: /Ran pnpm test api\/events/ })).toBeDefined()
  expect(within(log).getByRole('button', { name: /Opened the activity feed/ })).toBeDefined()

  expect(screen.getByText('Live', { selector: '[role="status"]' })).toBeDefined()
  expect(screen.getByText('Watching · read-only')).toBeDefined()
  expect(screen.getByText('pnpm test api/events')).toBeDefined()
  expect(screen.getByRole('group', { name: 'Replay' })).toBeDefined()
  expect(screen.getByRole('slider', { name: 'Recorded steps' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Back to live' }).getAttribute('aria-pressed')).toBe(
    'true',
  )

  const bar = screen.getByRole('group', { name: 'Approval needed' })
  expect(bar.getAttribute('data-protected')).toBe('flex')
  expect(bar.textContent).toContain('npm install ws@8')
  expect(within(bar).getByRole('button', { name: 'Approve' })).toBeDefined()
  expect(within(bar).getByRole('button', { name: 'Deny' })).toBeDefined()
  // Nothing takes text: the one input is the slider through what is recorded.
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(
    document.querySelector('input:not([type="range"]), textarea, [contenteditable="true"]'),
  ).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  expect(screen.getByRole('menuitem', { name: 'Open in terminal' }).getAttribute('href')).toBe(
    '/terminal',
  )
})

test('a step takes the replay back, and an approval is never answered from the past', () => {
  renderScreen()
  fireEvent.click(screen.getByRole('button', { name: /Opened the activity feed/ }))
  expect(screen.getByText('replay · step 2 of 3')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Back to live' }).getAttribute('aria-pressed')).toBe(
    'false',
  )
  expect(screen.queryByRole('group', { name: 'Approval needed' })).toBeNull()
  expect(screen.getByText('Watching · read-only')).toBeDefined()
})

test('a replay hands an open approval back to live through a protected chip', () => {
  renderScreen()
  fireEvent.click(screen.getByRole('button', { name: /Opened the activity feed/ }))
  const chip = screen.getByRole('button', { name: 'Needs you — go live' })
  expect(chip.getAttribute('data-protected')).toBe('inline-flex')
  fireEvent.click(chip)
  expect(screen.getByRole('group', { name: 'Approval needed' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Needs you — go live' })).toBeNull()
})

test('the approval bar sends the same decision as the classic Watch card', async () => {
  const answered: Approval = {
    ...approval,
    status: 'approved',
    phase: 'decided',
    actionable: false,
    delivery: 'applied',
    decision: {
      choice: 'once',
      by: 'you',
      at: '2026-10-24T09:18:00.000Z',
    },
  }
  const fetchMock = vi.fn(async () => Response.json(answered))
  vi.stubGlobal('fetch', fetchMock)
  renderScreen()
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  // RT.U1-20: an answered request leaves at once.
  expect(screen.queryByRole('group', { name: 'Approval needed' })).toBeNull()
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toBe('/api/approvals/approval-ws/decision')
  expect(init.method).toBe('POST')
  expect(JSON.parse(String(init.body))).toEqual({ choice: 'once' })
})

test('a connector’s call beside the screen shows the mail’s names, and its yes says that they were shown', async () => {
  const fetchMock = vi.fn(async () => Response.json(mailRequest(1)))
  vi.stubGlobal('fetch', fetchMock)
  renderScreen([mailRequest(1)])
  expect(namesIn(screen.getByRole('group', { name: 'Approval needed' }))).toEqual(NAMES(1))
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  expect(JSON.parse(String(init.body))).toEqual({ choice: 'once', ticked: [1] })
})

test('a request whose answer is on its way can’t be answered again, and the oldest other one is shown', () => {
  const older = { ...approval, id: 'older', command: 'ls', createdAt: '2026-10-24T09:01:00.000Z' }
  const newer = { ...approval, id: 'newer', command: 'pwd', createdAt: '2026-10-24T09:20:00.000Z' }
  renderScreen([newer, { ...approval, delivery: 'delivering' }, older])
  const bar = screen.getByRole('group', { name: 'Approval needed' })
  expect(bar.textContent).toContain('ls')
  expect(bar.textContent).toContain('1 of 2')
  expect(bar.textContent).not.toContain('npm install ws@8')
  cleanup()
  renderScreen([{ ...approval, delivery: 'delivering' }])
  expect(screen.queryByRole('group', { name: 'Approval needed' })).toBeNull()
})

test('a failed delivery offers a retry', () => {
  renderScreen([{ ...approval, delivery: 'failed' }])
  const bar = screen.getByRole('group', { name: 'Approval needed' })
  expect(bar.textContent).toContain('Couldn’t deliver your answer. Try again.')
  expect(within(bar).getByRole('button', { name: 'Retry' })).toHaveProperty('disabled', false)
})

test('a non-actionable approval links to its job when its card names one', () => {
  render(
    <ScreenRoot>
      <BoldScreenView
        agent={builder}
        frames={frames}
        markers={markers}
        approvals={[{ ...approval, actionable: false }]}
        jobs={[{ id: 'job-feed', title: 'Activity feed' } as Job]}
        messages={
          [
            {
              id: 'approval:approval-ws',
              roomId: 'team-room',
              jobId: 'job-feed',
              author: { kind: 'agent', agentId: 'builder' },
              to: [],
              parts: [{ kind: 'approval', approvalId: approval.id }],
              createdAt: approval.createdAt,
              streaming: false,
              refs: [],
            },
          ] satisfies Message[]
        }
      />
    </ScreenRoot>,
  )
  expect(screen.getByRole('link', { name: 'Answer in the job' }).getAttribute('href')).toBe(
    '/b?job=job-feed',
  )
})

test('the asked-you card comes before the step list', () => {
  renderScreen()
  const bar = screen.getByRole('group', { name: 'Approval needed' })
  expect(bar.textContent).toContain('Asked you at')
  expect(
    bar.compareDocumentPosition(screen.getByRole('region', { name: 'What builder did' })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})
