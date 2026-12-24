import type { CodingSwitch } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { codexInfo, type } from '../add-agent-test-helpers.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { EnginesCard } from './EnginesCard.tsx'
import { button, field, refusal, serve } from './providers-test-utils.tsx'

// The switch of Claude Code in Settings › Connections, "Engines" (RT.CC-1).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

type Program = NonNullable<CodingSwitch['program']>
const claude = (over: Partial<CodingSwitch> = {}): CodingSwitch => ({
  ...{ runtime: 'claude-code', label: 'Claude Code', on: false, atOnce: 1, program: null },
  ...over,
})
const found = (signedIn: Program['signedIn']): Program => ({
  ...{ state: 'ready', version: '2.1.300', message: null, signedIn },
})
const SWITCH = 'PATCH coding-agents/switches/claude-code'

/** A made-up server that keeps the switch. */
function open(first: CodingSwitch, answers: Parameters<typeof serve>[0] = {}) {
  let now = first
  const served = serve({
    'GET model-providers': () => Response.json({ items: [] }),
    'GET coding-agents/switches': () => Response.json({ items: [now] }),
    'GET coding-agents/runtimes': () =>
      Response.json({
        items: now.on
          ? [codexInfo({ runtime: 'claude-code', label: 'Claude Code', ...now.program })]
          : [],
      }),
    [SWITCH]: (body) => {
      const { on = now.on, atOnce = now.atOnce } = body as Partial<CodingSwitch>
      now = { ...now, on, atOnce, program: on ? found('signed_out') : null }
      return Response.json(now)
    },
    ...answers,
  })
  renderInRoom(<EnginesCard />)
  return { ...served, set: (next: CodingSwitch) => Response.json((now = next)) }
}
const toggle = () =>
  screen.findByRole<HTMLInputElement>('switch', { name: 'Use Claude Code on this computer' })
const row = () => screen.queryByRole('row', { name: /^Claude Code/ })

test('off: it says that nothing is started, no row, no sign-in button', async () => {
  open(claude())
  expect((await toggle()).checked).toBe(false)
  expect(
    screen.getByText(
      'Score doesn’t start it while this is off. It uses your own Claude sign-in, and what its agents do counts on your plan’s limits. For steady work of many agents, use an API key.',
    ),
  ).toBeDefined()
  expect(row()).toBeNull()
  expect(screen.queryByLabelText(/Turns at once/)).toBeNull()
  expect(screen.queryByRole('button', { name: /Sign in/ })).toBeNull()
  expect((await toggle()).closest('form')?.getAttribute('data-protected')).toBe('block')
})

test('on takes the password, which is kept nowhere; off takes none', async () => {
  const answers = [
    () => refusal('wrong_password', 403, undefined, 'That isn’t the security password.'),
    () => set(claude({ on: true, program: found('signed_in') })),
    () => set(claude()),
  ]
  const { by, set } = open(claude(), { [SWITCH]: () => answers.shift()!() })
  fireEvent.click(await toggle())
  // Not on yet: it only asks.
  expect((await toggle()).checked).toBe(false)
  expect(by('PATCH')).toEqual([])
  expect(button('Turn on').disabled).toBe(true)
  expect(document.activeElement).toBe(field('Security password'))
  type('Security password', 'wrong one')
  expect(document.body.innerHTML).not.toContain('wrong one')
  fireEvent.click(button('Turn on'))
  expect(await screen.findByText('That isn’t the security password.')).toBeDefined()
  expect(field('Security password').value).toBe('')
  type('Security password', 'right one')
  fireEvent.click(button('Turn on'))
  await waitFor(async () => expect((await toggle()).checked).toBe(true))
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.click(await toggle())
  await waitFor(async () => expect((await toggle()).checked).toBe(false))
  expect(by('PATCH').map(({ body }) => body)).toEqual([
    { on: true, password: 'wrong one' },
    { on: true, password: 'right one' },
    { on: false },
  ])
})

test('Not now closes the question and sends nothing', async () => {
  const { by } = open(claude())
  fireEvent.click(await toggle())
  type('Security password', 'typed')
  fireEvent.click(button('Not now'))
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.click(await toggle())
  expect(field('Security password').value).toBe('')
  expect(button('Turn on').disabled).toBe(true)
  expect(by('PATCH')).toEqual([])
})

test.each([
  ['signed_in', 'Signed in', false],
  ['signed_out', 'Not signed in', true],
  ['unknown', 'Couldn’t check', true],
] as const)('on and %s: %s', async (signedIn, text, told) => {
  open(claude({ on: true, program: found(signedIn) }))
  await waitFor(() => expect(row()?.textContent).toContain(text))
  expect(row()!.textContent?.includes('Sign in by running claude in a terminal.')).toBe(told)
  expect(screen.queryByRole('button', { name: /^Sign in/ })).toBeNull()
})

test('on but not installed: it says so and where to get it, with no sign-in words (RT.CC-5)', async () => {
  const message = 'Claude Code (claude) is not installed or not on PATH.'
  open(
    claude({
      on: true,
      program: { state: 'not_installed', version: null, message, signedIn: 'unknown' },
    }),
  )
  expect((await toggle()).checked).toBe(true)
  await waitFor(() => expect(row()?.textContent).toContain('Not installed'))
  expect(row()!.textContent).toContain(`${message} You get it at claude.com/claude-code.`)
  expect(row()!.textContent).not.toContain('Sign in by')
  expect(button('Check again').disabled).toBe(false)
  expect(screen.queryByText(/while this is off/)).toBeNull()
})

test('Check again asks the program afresh', async () => {
  const { set, sent } = open(claude({ on: true, program: found('signed_out') }))
  const again = await screen.findByRole('button', { name: 'Check again' })
  set(claude({ on: true, program: found('signed_in') }))
  const before = sent.length
  fireEvent.click(again)
  await waitFor(() => expect(row()?.textContent).toContain('Signed in'))
  expect(sent.slice(before).some(({ path }) => path === 'coding-agents/switches')).toBe(true)
})

test('how many turns run at once is changed without a password', async () => {
  const { by } = open(claude({ on: true, program: found('signed_in') }))
  const choice = await screen.findByLabelText<HTMLSelectElement>(/Turns at once/)
  expect([...choice.options].map(({ value }) => value)).toEqual(['1', '2', '3'])
  fireEvent.change(choice, { target: { value: '2' } })
  await waitFor(() => expect(by('PATCH').map(({ body }) => body)).toEqual([{ atOnce: 2 }]))
  await waitFor(() => expect(choice.value).toBe('2'))
})

// RT.CC-2
test('Antigravity has its own switch beside it, which says whose plan it uses and who may read what is sent', async () => {
  const items: CodingSwitch[] = [
    claude(),
    {
      ...{ runtime: 'antigravity', label: 'Antigravity', on: true, atOnce: 1 },
      program: { ...found('unknown'), version: '1.4.0' },
    },
  ]
  open(claude(), {
    'GET coding-agents/switches': () => Response.json({ items }),
    'GET coding-agents/runtimes': () =>
      Response.json({ items: [codexInfo({ runtime: 'antigravity', label: 'Antigravity' })] }),
  })
  const its = await screen.findByRole<HTMLInputElement>('switch', {
    name: 'Use Antigravity on this computer',
  })
  expect([its.checked, (await toggle()).checked]).toEqual([true, false])
  expect(its.closest('form')?.textContent).toContain(
    'It uses your own Google sign-in and plan. On a personal account Google may use what you send, and people may read it: turn that off in Antigravity’s settings, and keep client data out.',
  )
  const line = await screen.findByRole('row', { name: /^Antigravity/ })
  await waitFor(() => expect(line.textContent).toContain('Couldn’t check'))
  expect(line.textContent).toContain('Sign in by running agy in a terminal.')
  expect(screen.queryByRole('button', { name: /^Sign in/ })).toBeNull()
})
