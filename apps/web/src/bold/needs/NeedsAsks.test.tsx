import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { focusManager } from '@tanstack/react-query'
import { open, shellState } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'
import { letStand, makeAsk, STATES } from '../code/ask-test-helpers.tsx'
import type { CodeAsk } from '@score/contract'

// RT.U4-8, RT.U4-9: what waits in Code stands under the bell, in the order by time of all the others, and the bell counts it.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function serve(asks: () => Response, answer?: (body: { choice: string }) => Response) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input, 'http://x')
    if (pathname === '/api/code/asks') return asks()
    if (pathname.startsWith('/api/code/asks/') && answer)
      return answer(JSON.parse(init.body as string) as { choice: string })
    return shellFetch(input)
  })
}
const badge = () => screen.findAllByRole('button', { name: 'Needs you, 1 waiting' })

test('an open ask is one card with “You started it from Code”, and the answer takes it away', async () => {
  let ask: CodeAsk = makeAsk('push')
  serve(
    () => Response.json({ asks: [ask] }),
    ({ choice }) => {
      ask = { ...ask, state: choice === 'allow' ? 'used' : 'refused' }
      return Response.json(ask)
    },
  )
  open('/b/needs-you')
  expect(await screen.findByText('You started it from Code.')).toBeTruthy()
  expect((await badge()).length).toBeGreaterThan(0)
  expect(screen.getByText('https://git.example/team/score.git')).toBeTruthy()
  letStand()
  fireEvent.click(screen.getByRole('button', { name: 'Push 2 commits' }))
  // A push that was allowed here also says here how it goes.
  expect(await screen.findByText(/You said yes\. Pushing…/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Refuse' })).toBeNull()
  await waitFor(() => expect(screen.queryAllByRole('button', { name: /waiting/ })).toEqual([]))
})

test('of all the states only an open one waits here', async () => {
  const asks = STATES.map((over, at) => makeAsk('push', { ...over, id: `ask-${at}` }))
  serve(() => Response.json({ asks }))
  open('/b/needs-you')
  expect(await screen.findAllByText('You started it from Code.')).toHaveLength(1)
  expect((await badge()).length).toBeGreaterThan(0)
})

test('a server without Code, and a browser that isn’t paired, have nothing here; a failed read says so', async () => {
  const no = (status: number) => () =>
    Response.json({ error: { code: 'x', message: 'No.' } }, { status })
  for (const status of [404, 401]) {
    serve(no(status))
    open('/b/needs-you')
    expect(await screen.findByText('Nothing waiting.')).toBeTruthy()
    cleanup()
  }
  serve(no(503))
  open('/b/needs-you')
  expect(await screen.findByText(/Couldn’t check everything/)).toBeTruthy()
})

/** The groups of the panel from top to bottom, and the cards of Code by their places. */
const groups = () =>
  [...document.querySelectorAll('.bold-needs-panel .bold-needs-section')].map((one) =>
    one.getAttribute('aria-label'),
  )
const cards = () =>
  [...document.querySelectorAll<HTMLElement>('[data-pin-key^="ask:"]')]
    .toSorted((a, b) => Number(a.style.order) - Number(b.style.order))
    .map((card) => card.dataset.pinKey)
const askAt = (id: string, at: string) => makeAsk('push', { id, at })
const EARLY = '2026-10-24T09:01:00.000Z'
const LATE = '2026-10-24T09:30:00.000Z'

test('Code stands among the chats by the time of its newest question, and so do its cards', async () => {
  // The other request is of 09:03, and names no chat.
  for (const [asks, wanted] of [
    [
      [askAt('old', EARLY), askAt('new', LATE)],
      ['Code', 'No chat yet'],
    ],
    [[askAt('old', EARLY)], ['No chat yet', 'Code']],
  ] as const) {
    shellState.approvalFixture = true
    serve(() => Response.json({ asks }))
    open('/b/needs-you')
    await waitFor(() => expect(groups()).toEqual(wanted))
    await waitFor(() => expect(cards()).toEqual(asks.map(({ id }) => `ask:${id}`).toReversed()))
    // Each is one card and one of the bell's number, which stands on it once.
    const bells = await screen.findAllByRole('button', {
      name: `Needs you, ${asks.length + 1} waiting`,
    })
    for (const bell of bells) expect(bell.textContent).toBe(`${asks.length + 1}`)
    cleanup()
  }
})

test('while a person is at the cards a new question of Code comes after what they look at', async () => {
  shellState.approvalFixture = true
  let asks = [askAt('old', EARLY)]
  serve(() => Response.json({ asks }))
  open('/b/needs-you')
  await waitFor(() => expect(groups()).toEqual(['No chat yet', 'Code']))
  await waitFor(() => expect(cards()).toEqual(['ask:old']))
  fireEvent.pointerMove(screen.getByText('You started it from Code.'))
  asks = [askAt('old', EARLY), askAt('new', LATE)]
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await waitFor(() => expect(cards()).toHaveLength(2))
  expect(cards()).toEqual(['ask:old', 'ask:new'])
  expect(groups()).toEqual(['No chat yet', 'Code'])
  focusManager.setFocused(undefined)
})

// NEW U4-13h: right after opening, before the order is kept by itself.
test('while a person has scrolled the cards (a finger, a wheel) a new question of Code comes after what they look at', async () => {
  shellState.approvalFixture = true
  let asks = [askAt('old', EARLY)]
  serve(() => Response.json({ asks }))
  open('/b/needs-you')
  await waitFor(() => expect(groups()).toEqual(['No chat yet', 'Code']))
  await waitFor(() => expect(cards()).toEqual(['ask:old']))
  const box = document.querySelector('.bold-needs-scroll')!
  box.scrollTop = 40
  fireEvent.scroll(box)
  asks = [askAt('old', EARLY), askAt('new', LATE)]
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await waitFor(() => expect(cards()).toHaveLength(2))
  expect(cards()).toEqual(['ask:old', 'ask:new'])
  expect(groups()).toEqual(['No chat yet', 'Code'])
  focusManager.setFocused(undefined)
})
