import type { Approval, BotScreenStatus, SharedBrowserSettings, WatchFrame } from '@score/contract'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { button, field, reader, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { BoldSharedBrowserPage } from './BoldSharedBrowserPage.tsx'
import { withStep } from './shared-browser-queries.ts'

// The page of the shared browser (RT.R6-9): off, on, who drives, and the four acts with their dialog.

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const settings: SharedBrowserSettings = {
  on: true,
  note: 'A note.',
  readers: [reader('builder')],
}
const size = { width: 800, height: 600, frameSeq: 1 }
const control = {
  takeoverId: 'to1',
  since: '2026-12-24T09:08:00.000Z',
  idleExpiresAt: new Date(Date.now() + 300_000).toISOString(),
  expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
}
const step = (agentId: string, seq: number, at: string, caption: string): WatchFrame => ({
  ...{ seq, at, agentId, runId: null, surface: 'browser', caption },
  browser: { url: 'https://a.example/', title: 'A', imageUrl: null, shared: true },
})
const ask: Approval = {
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'builder', cwd: null },
  title: 'Open bank.example in the shared browser, with your sign-ins',
  command: 'https://bank.example/',
  description: 'You may be signed in there.',
  choices: ['once', 'deny'],
  ...{ createdAt: '2026-12-24T09:08:00.000Z', expiresAt: null, decision: null },
  ...{ delivery: 'none', blocking: null, refs: [] },
  sandbox: { kind: 'shared-desk', network: false, folder: null },
}

function open(
  start: Partial<SharedBrowserSettings> = {},
  screenNow: BotScreenStatus = { state: 'off' },
  answers: Parameters<typeof serve>[0] = {},
) {
  let now = { ...settings, ...start }
  let status = screenNow
  const server = serve({
    'GET settings/shared-browser': () => Response.json(now),
    'PUT settings/shared-browser': (body) => {
      now = { ...now, on: (body as { on: boolean }).on }
      return Response.json(now)
    },
    'GET shared-browser': () => Response.json(status),
    'GET shared-browser/steps': () => Response.json({ asOfSeq: 1, items: [] }),
    'GET agents': () => Response.json({ asOfSeq: 1, items: agents }),
    'GET approvals': () => Response.json({ asOfSeq: 1, items: [], nextCursor: null }),
    'GET session/security': () =>
      Response.json({
        ...{ passwordSet: true, origins: [], terminal: false, terminalUnavailable: null },
        ...{ unlockedUntil: null, serverNow: new Date().toISOString() },
      }),
    'POST shared-browser/take-over': () => {
      status = { state: 'running', ...size, control }
      return Response.json({
        ...{ takeoverId: 'to1', since: control.since, expiresAt: control.expiresAt },
      })
    },
    'POST shared-browser/hand-back': () => {
      status = { state: 'running', ...size }
      return new Response(null, { status: 204 })
    },
    'POST shared-browser/forget': () => new Response(null, { status: 204 }),
    ...answers,
  })
  renderInRoom(<BoldSharedBrowserPage />)
  return server
}
const pressed = (name: string) => button(name).getAttribute('aria-pressed')

test('turned on with the password in Score’s own dialog, which says the risk in one sentence', async () => {
  let tries = 0
  const { by } = open({ on: false }, undefined, {
    'PUT settings/shared-browser': () =>
      ++tries === 1 ? refusal('wrong_password', 403) : Response.json(settings),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on…' }))
  const dialog = screen.getByRole('dialog', { name: 'Turn on the shared browser?' })
  expect(dialog.getAttribute('data-protected')).toBe('block')
  expect(dialog.querySelector('.bold-sb-risk')!.textContent).toMatch(
    /^The risk: Chrome runs here without its inner sandbox, [^.]+\.$/,
  )
  // Whose programs could read its sign-ins is said before anybody signs in.
  expect(dialog.textContent).toContain('could read its sign-ins from the disk: builder (Codex).')
  expect(document.activeElement).toBe(field('Security password'))
  expect(button('Turn on').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'not-this-one' } })
  fireEvent.click(button('Turn on'))
  await within(dialog).findByRole('alert')
  expect(field('Security password').value).toBe('')
  expect(document.body.innerHTML).not.toContain('not-this-one')
  fireEvent.change(field('Security password'), { target: { value: 'the-right-one' } })
  fireEvent.click(button('Turn on'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(by('PUT').map(({ body }) => body)).toEqual([
    { on: true, password: 'not-this-one' },
    { on: true, password: 'the-right-one' },
  ])
  expect(await screen.findByRole('group', { name: 'Who drives' })).toBeDefined()
})

test.each([
  ['nobody', { state: 'off' }, 'Agents drive', false, false],
  ['starting', { state: 'off', starting: true }, 'Agents drive', false, false],
  ['an agent', { state: 'running', ...size, agent: { id: 'lead', name: 'lead' } }, 'lead drives', true, false], // prettier-ignore
  ['no agent now', { state: 'running', ...size }, 'Agents drive', true, false],
  ['a person elsewhere', { state: 'human' }, 'Agents drive', false, false],
  ['this person', { state: 'running', ...size, control }, 'Agents drive', false, true],
] as [string, BotScreenStatus, string, boolean, boolean][])(
  'who drives: %s',
  async (_who, status, agentHalf, agentsDrive, youDrive) => {
    open({}, status)
    const group = await screen.findByRole('group', { name: 'Who drives' })
    await waitFor(() => expect(screen.queryByText('Checking the screen…')).toBeNull())
    expect(group.getAttribute('data-protected')).toBe('inline-flex')
    expect(pressed(agentHalf)).toBe(String(agentsDrive))
    expect(pressed('You drive')).toBe(String(youDrive))
    expect(screen.queryByText('You have control', { selector: '.bold-to-pill' }) !== null).toBe(youDrive) // prettier-ignore
    if (status.state === 'human') {
      expect(screen.getByText('Another browser has control')).toBeDefined()
      expect(button('You drive').disabled).toBe(true)
    }
    expect(screen.queryByRole('button', { name: 'Open' }) !== null).toBe(
      status.state === 'off' && !status.starting,
    )
  },
)

test('Open and “You drive” ask in the dialog; “Agents drive” gives it back', async () => {
  const { by } = open()
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }))
  const dialog = screen.getByRole('dialog', { name: 'Drive the shared browser?' })
  // The words of its own, not an agent's desktop.
  expect(dialog.textContent).toContain('Sign in only to accounts your agents need.')
  fireEvent.change(await within(dialog).findByLabelText('Security password'), {
    target: { value: 'made-up' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'I drive' }))
  expect(await screen.findByRole('application')).toBeDefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText(/You choose where to go/)).toBeDefined()
  fireEvent.click(button('Agents drive'))
  await waitFor(() => expect(pressed('Agents drive')).toBe('true'))
  expect(screen.getByText(/^You handed control back at .*Agents can use it again\.$/)).toBeDefined()
  expect(by('POST').map(({ path }) => path)).toEqual([
    'shared-browser/take-over',
    'shared-browser/hand-back',
  ])
  expect(document.body.innerHTML).not.toContain('made-up')
})

test('Forget says that every sign-in goes and takes the password; Turn off says what stays', async () => {
  const { by } = open()
  fireEvent.click(await screen.findByRole('button', { name: 'Forget this browser…' }))
  const forget = screen.getByRole('dialog', { name: 'Forget this browser?' })
  expect(forget.textContent).toContain('all its sign-ins, cookies and history are deleted')
  fireEvent.change(field('Security password'), { target: { value: 'made-up' } })
  fireEvent.click(button('Forget it'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(by('POST').map(({ path, body }) => [path, body])).toEqual([
    ['shared-browser/forget', { password: 'made-up' }],
  ])
  fireEvent.click(button('Turn off…'))
  const off = screen.getByRole('dialog', { name: 'Turn off the shared browser?' })
  expect(off.textContent).toContain('You stay signed in to its sites.')
  expect(within(off).queryByLabelText('Security password')).toBeNull()
  // Escape leaves everything as it is.
  fireEvent.keyDown(off, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(by('PUT')).toEqual([])
  fireEvent.click(button('Turn off…'))
  fireEvent.click(button('Turn off'))
  expect(await screen.findByRole('button', { name: 'Turn on…' })).toBeDefined()
  expect(by('PUT').map(({ body }) => body)).toEqual([{ on: false }])
})

test.each([
  ['a Score without one', refusal('not_found', 404), /This Score has no shared browser/],
  ['a browser that isn’t paired', refusal('not_paired', 401), /pair/i],
  ['an error', refusal('internal', 500, undefined, 'It broke.'), /shared browser/],
])('%s says so, and offers no switch', async (_name, answer, words) => {
  open({}, undefined, { 'GET settings/shared-browser': () => answer.clone() })
  expect((await screen.findByRole('alert')).textContent).toMatch(words)
  expect(screen.queryByRole('group', { name: 'Who drives' })).toBeNull()
  expect(screen.queryByRole('button', { name: /^(Turn on…|Open)$/ })).toBeNull()
})

test('its steps name the agent; a question about it stands there, one about an own screen doesn’t', async () => {
  open(
    {},
    { state: 'running', ...size, address: 'https://a.example/x' },
    {
      'GET shared-browser/steps': () =>
        Response.json({
          asOfSeq: 1,
          items: Array.from(
            { length: 8 },
            (_, index) =>
          step(index % 2 ? 'lead' : 'builder', index + 1, `2026-12-24T09:0${index}:00.000Z`, `Step ${index}`), // prettier-ignore
          ),
        }),
      'GET approvals': () =>
        Response.json({
          ...{ asOfSeq: 1, nextCursor: null },
          items: [
            ask,
            { ...ask, id: 'a2', command: 'https://own.example/', sandbox: { ...ask.sandbox!, kind: 'desk' } }, // prettier-ignore
          ],
        }),
    },
  )
  const list = await screen.findByRole('list')
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((row) => row.textContent),
  ).toHaveLength(6)
  expect(within(list).getByText('Step 7').closest('li')!.textContent).toContain('lead · ')
  fireEvent.click(button('Show all 8'))
  expect(screen.getByText('Step 0')).toBeDefined()
  expect(await screen.findByText('https://bank.example/')).toBeDefined()
  expect(screen.queryByText('https://own.example/')).toBeNull()
  expect(document.querySelector('.bold-screen-address')!.textContent).toContain('a.example/x')
})

test('a tab out of sight asks nothing; a browser that is off is asked every 5 seconds, a live one each second', async () => {
  vi.useFakeTimers()
  let sight: DocumentVisibilityState = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => sight)
  let status: BotScreenStatus = { state: 'off' }
  const { sent } = open({}, undefined, { 'GET shared-browser': () => Response.json(status) })
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const asked = async (ms: number) => {
    const before = sent.length
    await pass(ms)
    return sent.slice(before).filter(({ path }) => path === 'shared-browser').length
  }
  await pass(100)
  expect(await asked(60_000)).toBeLessThanOrEqual(12)
  // Somebody waits for one that is starting.
  status = { state: 'off', starting: true }
  await pass(5_000)
  expect(await asked(10_000)).toBeGreaterThan(8)
  status = { state: 'running', ...size }
  await pass(5_000)
  const live = await asked(60_000)
  expect(live).toBeGreaterThan(50)
  expect(live).toBeLessThanOrEqual(60)
  sight = 'hidden'
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await pass(1_000)
  expect(await asked(60_000)).toBe(0)
})

test('the list of steps: each step once in its newest form, in order, the last 30', () => {
  const steps = fc.array(
    fc.record({ agent: fc.constantFrom('a', 'b'), seq: fc.nat(40), minute: fc.nat(59) }),
    { maxLength: 80 },
  )
  fc.assert(
    fc.property(steps, (items) => {
      const frames = items.map(({ agent, seq, minute }, index) =>
        step(agent, seq, `2026-12-24T09:${String(minute).padStart(2, '0')}:00.000Z`, `${index}`),
      )
      const list = frames.reduce<WatchFrame[]>(withStep, [])
      const keys = list.map(({ agentId, seq }) => `${agentId} ${seq}`)
      expect(new Set(keys).size).toBe(keys.length)
      expect(list.length).toBeLessThanOrEqual(30)
      expect(list.map(({ at }) => at)).toEqual(list.map(({ at }) => at).sort())
      for (const shown of list) {
        const newest = frames.findLast((one) => one.agentId === shown.agentId && one.seq === shown.seq) // prettier-ignore
        expect(shown.caption).toBe(newest!.caption)
      }
    }),
    { numRuns: 100 },
  )
})
