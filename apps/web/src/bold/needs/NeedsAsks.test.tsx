import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { open } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'
import { letStand, makeAsk, STATES } from '../code/ask-test-helpers.tsx'
import type { CodeAsk } from '@score/contract'

// RT.U4-8: what waits in Code stands in Needs you, and the badge counts it.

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
