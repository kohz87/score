import { cleanup, screen, waitFor, within } from '@testing-library/react'
import type { StartedGoal } from '@score/contract'
import { afterEach, expect, test, vi } from 'vitest'
import { open } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'

// Decision 240: a goal that Score paused is one card under the bell.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const goal = (id: string, paused: StartedGoal['paused']): StartedGoal => ({
  ...{ id, roomId: 'direct-builder', jobId: `chat-${id}`, agentId: 'builder', name: 'Atlas' },
  ...{ text: `Tidy list ${id}`, state: paused ? 'paused' : 'running', paused },
})
const serve = (answer: () => Response) =>
  vi.stubGlobal('fetch', async (input: string) =>
    new URL(input, 'http://x').pathname === '/api/goals/started' ? answer() : shellFetch(input),
  )

test('a paused goal is a card that says why and leads to its chat; one at work isn’t there', async () => {
  const note = 'Atlas asked Birch 3 times with nothing new.'
  const paused = { reason: 'brake', note, at: '2026-12-24T08:00:00.000Z' } as const
  serve(() => Response.json({ asOfSeq: 1, goals: [goal('one', paused), goal('two', null)] }))
  open('/b/connectors')
  const bells = await screen.findAllByRole('button', { name: 'Needs you, 1 waiting' })
  bells[0]!.click()
  const card = within(
    await screen.findByRole('article', {
      name: 'Needs you: Atlas’s goal: It gets nowhere, so it paused',
    }),
  )
  expect(card.getByText(note)).toBeTruthy()
  expect(card.getByText(/Tidy list one/)).toBeTruthy()
  expect(card.getByRole('link', { name: 'Open the goal' }).getAttribute('href')).toBe(
    '/b?with=builder&chat=chat-one',
  )
  expect(screen.queryByText(/Tidy list two/)).toBeNull()
})

test('a goal that the person stopped asks for nothing; one that waits for an answer does', async () => {
  const at = '2026-12-24T08:00:00.000Z'
  const you = goal('one', { reason: 'you', note: null, at })
  serve(() => Response.json({ asOfSeq: 1, goals: [you, goal('two', { ...you.paused!, reason: 'asks' })] })) // prettier-ignore
  open('/b/connectors')
  const bells = await screen.findAllByRole('button', { name: 'Needs you, 1 waiting' })
  bells[0]!.click()
  expect(await screen.findByText(/Tidy list two/)).toBeTruthy()
  expect(screen.queryByText(/Tidy list one/)).toBeNull()
})

test('an older server has no goals, and that is no failed read', async () => {
  serve(() => Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 }))
  open('/b/connectors')
  const bells = await screen.findAllByRole('button', { name: 'Needs you' })
  bells[0]!.click()
  await waitFor(() => expect(screen.getByText('Nothing waiting.')).toBeTruthy())
  expect(screen.queryByText(/Couldn’t check everything/)).toBeNull()
})
