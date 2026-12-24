import { pastAgentsRemoved } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PastAgentsNews } from './PastAgentsNews.tsx'
import { serve } from './providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from './room/room-test-utils.tsx'

// RT.CC-10: the one line on the Agents page about agents Score removed by itself.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const news = pastAgentsRemoved('antigravity', ['Gem', 'Dex'])

test('it says who was removed, and is gone once somebody has read it', async () => {
  const { sent } = serve({
    'GET past-agents': () => Response.json({ news }),
    'DELETE past-agents': () => new Response(null, { status: 204 }),
  })
  renderInRoom(<PastAgentsNews />)
  expect((await screen.findByRole('status')).textContent).toBe(
    'Antigravity is no longer part of Score. Gem and Dex were removed; their chats are kept.',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  expect(sent.filter(({ method }) => method === 'DELETE')).toHaveLength(1)
})

test('when that can’t be stored the line stays and says so', async () => {
  serve({
    'GET past-agents': () => Response.json({ news }),
    'DELETE past-agents': () => new Response('{}', { status: 500 }),
  })
  renderInRoom(<PastAgentsNews />)
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toMatch(/Couldn’t dismiss this. Try again.$/),
  )
})

test('without news there is no line', async () => {
  const { sent } = serve({ 'GET past-agents': () => Response.json({ news: null }) })
  const { container } = renderInRoom(<PastAgentsNews />)
  await waitFor(() => expect(sent.length).toBeGreaterThan(0))
  expect(container.querySelector('p')).toBeNull()
})
