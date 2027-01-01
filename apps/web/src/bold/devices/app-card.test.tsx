import type { AppUpdates } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { AppCard } from './AppCard.tsx'

// Settings › Devices, "New versions of the app" (decision 282).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const PATH = 'settings/devices/app'
const AT = '2027-01-01T10:00:00.000Z'
const none: AppUpdates = { on: true, setUp: true, checkedAt: AT, ready: null, held: null, lastProblem: null } // prettier-ignore
const ready = { version: '0.4.1', build: 10 }
const region = () => screen.findByRole('region', { name: 'New versions of the app' })

test('each thing a look can end with has its own words', async () => {
  const problem = 'Couldn’t reach GitHub. Score tries again by itself.'
  const cases: [Partial<AppUpdates>, string[], string[]][] = [
    [
      { setUp: false, checkedAt: null },
      ['Not set up yet', 'so it never asks GitHub'],
      ['answered'],
    ],
    [{ checkedAt: null }, ['Not looked yet', 'a few minutes after it starts'], ['answered']],
    [{ checkedAt: null, on: false }, ['Not looked yet', 'only when you press'], ['a few minutes']],
    [{}, ['No new app on GitHub', 'GitHub last answered'], []],
    [{ ready }, ['Version 0.4.1 is ready for your phones', 'GitHub last answered'], []],
    [{ ready, held: { version: '0.5.0', build: 12 } }, ['Version 0.5.0 needs a newer Score', 'Update Score'], ['0.4.1']], // prettier-ignore
    [{ lastProblem: problem }, ['The last look brought no app', problem], ['No new app']],
    [{ ready, lastProblem: problem }, ['Version 0.4.1 is ready', problem], []],
  ]
  for (const [over, said, not] of cases) {
    serve({ [`GET ${PATH}`]: () => Response.json({ ...none, ...over }) })
    renderInRoom(<AppCard />)
    const { textContent } = await region()
    for (const words of said) expect(textContent).toContain(words)
    for (const words of not) expect(textContent).not.toContain(words)
    expect(button('Check now').disabled).toBe(over.setUp === false)
    disposeRoomTest()
  }
})

test('the switch and the button, and a refusal in the place of the words', async () => {
  let now = none
  const server = serve({
    [`GET ${PATH}`]: () => Response.json(now),
    [`PUT ${PATH}`]: (body) => Response.json((now = { ...now, ...(body as { on: boolean }) })),
    [`POST ${PATH}/check`]: () => Response.json((now = { ...now, ready })),
  })
  renderInRoom(<AppCard />)
  await region()
  const box = screen.getByRole<HTMLInputElement>('checkbox', { name: /^Look for new app versions on GitHub/ }) // prettier-ignore
  expect(box.checked).toBe(true)
  fireEvent.click(box)
  await waitFor(() => expect(server.by('PUT')[0]?.body).toEqual({ on: false }))
  await waitFor(() => expect(now.on || box.checked).toBe(false))
  fireEvent.click(button('Check now'))
  expect(await screen.findByText('Version 0.4.1 is ready for your phones')).toBeDefined()
  expect(server.by('POST')[0]?.key).toBeTruthy()
  disposeRoomTest()
  serve({
    [`GET ${PATH}`]: () => Response.json(none),
    [`POST ${PATH}/check`]: () => refusal('unsupported', 409, undefined, 'Made up.'),
  })
  renderInRoom(<AppCard />)
  await region()
  fireEvent.click(button('Check now'))
  expect((await screen.findByText('Made up.')).getAttribute('role')).toBe('status')
  expect(button('Check now').disabled).toBe(false)
})
