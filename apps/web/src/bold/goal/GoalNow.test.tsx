import type { ChatWork } from '@score/contract'
import { fireEvent, screen, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { agents, disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx' // prettier-ignore
import { StatusCard } from '../work-status/StatusCard.tsx'
import { StepsWindow } from '../work-status/StepsWindow.tsx'
import { ResultsPlaceContext, showSteps, type ResultsPlace } from '../work-status/work-place.ts'
import { agentOf, steps, workOf as stepsOf } from '../work-status/work-samples.ts'
import { atWork, workOf } from './goal-test-helpers.tsx'
import { GoalStrip } from './GoalStrip.tsx'

afterEach(() => {
  showSteps(false)
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const use = { tokens: 1_240_000, price: { usd: 4.1 }, spentUsd: null, limits: [] }

function open(place: ResultsPlace, hasList: boolean, hasParts: boolean) {
  const goal = atWork(hasParts ? {} : { parts: [] })
  const at = { roomId: goal.roomId, jobId: goal.jobId, agents, onAnswer: () => undefined }
  const steps1: ChatWork = {
    ...stepsOf([agentOf('builder', hasList ? steps('x Read', '> Build') : [])], []),
    goal: { goalId: goal.id, round: goal.round },
  }
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      if (url.includes('/work-status')) return jsonResponse({ asOfSeq: 0, work: steps1 })
      if (url.endsWith('/goals/goal-1/work')) return jsonResponse({ asOfSeq: 0, work: workOf({ use }) }) // prettier-ignore
      if (url.endsWith('/goals/goal-1')) return jsonResponse({ asOfSeq: 0, goal })
      if (url.includes('/api/approvals?')) return jsonResponse({ asOfSeq: 0, items: [], nextCursor: null }) // prettier-ignore
      return jsonResponse({ asOfSeq: 0, rooms: [], directs: [] })
    }),
  )
  renderInRoom(
    <ResultsPlaceContext value={place}>
      <StatusCard {...at} />
      <StepsWindow {...at} />
      <GoalStrip goal={goal} agents={agents} changing={false} onChange={() => undefined} onStop={() => Promise.resolve(null)} />
    </ResultsPlaceContext>, // prettier-ignore
  )
}

for (const place of ['seen', 'behind', 'away'] as const)
  for (const hasList of [true, false])
    for (const hasParts of [true, false])
      test(`the goal's use opens from its strip: Results ${place}, ${hasList ? 'a' : 'no'} list, ${hasParts ? 'parts' : 'no parts'}`, async () => {
        open(place, hasList, hasParts)
        const strip = screen.getByRole('region', { name: 'Goal at work' })
        const button = await within(strip).findByRole('button', { name: /^Round 4/ })
        await act(async () => Promise.resolve())
        fireEvent.click(within(strip).getByRole('button', { name: /^Round 4/ }))
        expect(button).toBeTruthy()
        expect((await screen.findByRole('heading', { name: 'Used so far' })).parentElement!.textContent).toContain('1.2M tokens, ≈ $4.10') // prettier-ignore
        const inWindow = hasList && place !== 'seen'
        expect(screen.queryByRole('dialog') !== null).toBe(inWindow)
        if (hasParts) expect(screen.getByText('Goes through the app')).toBeTruthy()
        if (hasParts && inWindow) expect(screen.getByRole('heading', { name: 'Who does what' })).toBeTruthy() // prettier-ignore
      })

test('the window has both under the round at work, not under an earlier one', async () => {
  open('away', true, true)
  showSteps(true)
  const window = await screen.findByRole('dialog')
  const heading = await within(window).findByRole('heading', { name: 'Used so far' })
  const column = heading.closest('.wst-columns > div')!
  expect([...column.querySelectorAll('h3, h4')].map((one) => one.textContent)).toEqual(['Round 4', 'Now', 'Done', 'Who does what', 'Used so far']) // prettier-ignore
})
