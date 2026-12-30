import type { LinuxDesktopDriver } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { ScreenKinds, type Kind } from '../coding-screen/ScreenKinds.tsx'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { DesktopRow } from './DesktopRow.tsx'
import { namesOf } from './setup-words.ts'

// Setting up what operates a Linux desktop, on an agent's page and in Settings (decision 264; mock-up of 30 December 2026).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const PATH = 'settings/linux-desktop/driver'
const SECRET = 'a made-up password'
const first: LinuxDesktopDriver = {
  ...{ state: 'not_set_up', reason: null, short: null, got: 0, bytes: 31_457_280 },
  ...{ version: '0.86.0', source: 'https://example.com', licences: [], usedBy: [] },
}
/** A made-up server: `now` is how it stands there. */
function server(start: Partial<LinuxDesktopDriver> = {}) {
  const at = { now: { ...first, ...start } }
  const sent = serve({
    [`GET ${PATH}`]: () => Response.json(at.now),
    [`POST ${PATH}`]: (body) => {
      if ((body as { password: string }).password !== SECRET)
        return refusal('forbidden', 403, undefined, 'That isn’t the security password.')
      at.now = { ...first, usedBy: at.now.usedBy, state: 'downloading' }
      return Response.json(at.now)
    },
    [`DELETE ${PATH}`]: () => {
      at.now = first
      return Response.json(at.now)
    },
  })
  return Object.assign(at, sent)
}
function Agent({ start = null }: { start?: Kind | null }) {
  const [on, setOn] = useState<Kind | null>(start)
  return (
    <ScreenKinds
      {...{ name: 'Atlas', on, disabled: false, busy: false, problem: null }}
      ends={(kind) => `The ${kind} goes off now.`}
      onTurn={(kind, done) => {
        setOn(kind)
        done()
      }}
      onAsk={() => undefined}
    />
  )
}
const window_ = (name: string) => screen.findByRole('dialog', { name }, { timeout: 3000 })
const password = (text: string) =>
  fireEvent.change(field('Security password'), { target: { value: text } })

test('from the button to a desktop that is on: asked, a wrong password, on its way, there, turned on', async () => {
  const at = server()
  renderInRoom(<Agent />)
  const opener = await screen.findByRole('button', { name: 'Set up' })
  expect(screen.getByText('Not set up yet')).toBeDefined()
  // No switch that would only look like one.
  expect(screen.queryByRole('switch', { name: 'Desktop' })).toBeNull()
  fireEvent.click(opener)
  const asks = await window_('Set up the desktop?')
  for (const fact of ['Cua Driver 0.86.0', 'Its official page on GitHub', '31 MB', 'Only inside the desktop’s box'])
    expect(within(asks).getByText(fact)).toBeDefined() // prettier-ignore
  expect(document.activeElement).toBe(field('Security password'))
  expect(button('Download').disabled).toBe(true)
  password('another')
  fireEvent.click(button('Download'))
  expect((await screen.findByRole('alert')).textContent).toBe('That isn’t the security password.')
  expect(field('Security password').value).toBe('')
  await waitFor(() => expect(document.activeElement).toBe(field('Security password')))
  password(SECRET)
  fireEvent.click(button('Download'))
  const loads = await window_('Setting up the desktop')
  expect(loads).toBe(asks)
  at.now = { ...at.now, got: 12_900_000 }
  const bar = within(loads).getByRole('progressbar', { name: 'Download' })
  await waitFor(() => expect(bar.getAttribute('aria-valuetext')).toBe('12 of 31 MB'), { timeout: 3000 }) // prettier-ignore
  at.now = { ...at.now, state: 'ready', got: first.bytes }
  await window_('The desktop is ready')
  // It is on only when a person says so.
  expect((await screen.findByRole<HTMLInputElement>('switch', { name: 'Desktop' })).checked).toBe(false) // prettier-ignore
  fireEvent.click(button('Turn on for Atlas'))
  const box = screen.getByRole<HTMLInputElement>('switch', { name: 'Desktop' })
  expect(box.checked).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(box)
  expect(JSON.stringify(document.body.innerHTML)).not.toContain(SECRET)
})

test('“Turn on” asks first when the browser is on', async () => {
  const at = server()
  renderInRoom(<Agent start="browser" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Set up' }))
  password(SECRET)
  fireEvent.click(button('Download'))
  await window_('Setting up the desktop')
  at.now = { ...at.now, state: 'ready' }
  await window_('The desktop is ready')
  fireEvent.click(button('Turn on for Atlas'))
  await window_('Give Atlas a desktop instead?')
  expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Browser' }).checked).toBe(true)
  fireEvent.click(button('Use the desktop'))
  expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Desktop' }).checked).toBe(true)
})

test('closed while it is on its way it goes on, “Show” opens it again, and “Stop” ends it', async () => {
  const at = server({ state: 'downloading', got: 5_000_000 })
  renderInRoom(<Agent />)
  fireEvent.click(await screen.findByRole('button', { name: 'Show' }))
  fireEvent.click(button('Close'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(at.by('DELETE')).toEqual([])
  expect(document.activeElement).toBe(button('Show'))
  fireEvent.click(button('Show'))
  fireEvent.click(button('Stop'))
  await screen.findByRole('button', { name: 'Set up' })
  expect(at.by('DELETE')).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('one that failed says why, in a few words and in full, and is tried again with the password', async () => {
  const failed = { state: 'failed', reason: 'GitHub didn’t answer.', short: 'No answer.' } as const
  const at = server(failed)
  renderInRoom(<Agent />)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  const asks = await window_('The desktop couldn’t be set up')
  expect(within(asks).getByRole('alert').textContent).toBe('GitHub didn’t answer.')
  password(SECRET)
  fireEvent.click(within(asks).getByRole('button', { name: 'Try again' }))
  await window_('Setting up the desktop')
  expect(at.by('POST').map(({ body }) => body)).toEqual([{ password: SECRET }])
  cleanup()
  Object.assign(at, { now: { ...first, ...failed } })
  renderInRoom(<DesktopRow desktop={undefined} />)
  expect(await screen.findByText('Couldn’t be set up. No answer.')).toBeDefined()
})

test('Settings names who uses it; “Remove” says whose desktop goes off and asks for no password', async () => {
  const at = server({ state: 'ready', usedBy: ['Atlas', 'Birch'] })
  renderInRoom(<DesktopRow desktop={{ ready: true, reason: null }} />)
  expect(await screen.findByText('Cua Driver 0.86.0, 31 MB. Atlas and Birch use it.')).toBeDefined()
  fireEvent.click(button('Remove'))
  const asks = await window_('Remove Cua Driver?')
  expect(asks.textContent).toMatch(/The desktops of Atlas and Birch go off now, also in the middle of a round/) // prettier-ignore
  expect(asks.textContent).toMatch(/Desktops then stay off until you switch them on/)
  expect(within(asks).queryByLabelText('Security password')).toBeNull()
  fireEvent.click(button('Keep it'))
  expect(at.by('DELETE')).toEqual([])
  fireEvent.click(button('Remove'))
  fireEvent.click(
    within(await window_('Remove Cua Driver?')).getByRole('button', { name: 'Remove' }),
  )
  expect(await screen.findByText('Not set up yet. It needs Cua Driver, 31 MB.')).toBeDefined()
  expect(at.by('DELETE')).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test.each([
  [{ state: 'not_set_up' }, 'Not set up yet. It needs Cua Driver, 31 MB. Set it up on a computer.'],
  [{ state: 'ready' }, 'Cua Driver 0.86.0, 31 MB. No agent uses it. Remove it on a computer.'],
] as const)('a phone is told how it stands and gets no button: %o', async (start, words) => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone) Mobile' })
  server(start)
  renderInRoom(
    <>
      <DesktopRow desktop={undefined} />
      <Agent />
    </>,
  )
  expect(await screen.findByText(words)).toBeDefined()
  expect(screen.queryByRole('button')).toBeNull()
  if (start.state === 'not_set_up') expect(screen.getByText('Not set up yet')).toBeDefined()
})

test('what this computer lacks stands in place of who uses it', async () => {
  server({ state: 'ready' })
  renderInRoom(<DesktopRow desktop={{ ready: false, reason: 'Install “xfwm4” first.' }} />)
  expect(await screen.findByText(/31 MB\. Install “xfwm4” first\./)).toBeDefined()
  await act(() => Promise.resolve())
})

test('names are read as a list, and a long one is cut', () => {
  expect(namesOf(['A'])).toBe('A')
  expect(namesOf(['A', 'B', 'C'])).toBe('A, B and C')
  expect(namesOf(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more')
})
