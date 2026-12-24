import type { CodingRuntimeInfo, CodingSignedIn } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { codexInfo } from '../add-agent-test-helpers.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { EnginesCard } from './EnginesCard.tsx'
import { button, serve } from './providers-test-utils.tsx'

// Settings › Connections, "Engines": one row for each program, as Codex has (RT.CC-6).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

type Found = Partial<CodingRuntimeInfo> & { signedIn: CodingSignedIn }
/** A made-up server; `now` is what it finds. */
function open(claude: Found) {
  const now = { claude }
  const served = serve({
    'GET model-providers': () => Response.json({ items: [] }),
    'GET coding-agents/runtimes': () =>
      Response.json({
        items: [codexInfo({ runtime: 'claude-code', label: 'Claude Code', ...now.claude })],
      }),
    'GET coding-agents/runtimes/claude-code/sign-in': () =>
      Response.json({ status: now.claude.signedIn, run: null }),
  })
  renderInRoom(<EnginesCard />)
  return { ...served, now }
}
const row = (label: string) => screen.getByRole('row', { name: new RegExp(`^${label}`) })

test.each([
  ['signed_in', 'Signed in', false],
  ['signed_out', 'Not signed in', true],
  ['unknown', 'Couldn’t check', true],
] as const)('%s: %s, and how to sign in where it is needed', async (signedIn, text, told) => {
  open({ signedIn })
  await waitFor(() => expect(row('Claude Code').textContent).toContain(text))
  const how = 'Sign in by running claude in a terminal.'
  expect(row('Claude Code').textContent?.includes(how)).toBe(told)
  // Nothing to turn on or off, no number of turns, and no button that would sign in.
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByRole('button', { name: /^Sign in/ })).toBeNull()
})

test('not installed: it says so and where to get it, and isn’t asked for its sign-in (RT.CC-5)', async () => {
  const message = 'Claude Code (claude) is not installed or not on PATH.'
  const { sent } = open({ state: 'not_installed', version: null, message, signedIn: 'unknown' })
  await waitFor(() => expect(row('Claude Code').textContent).toContain('Not installed'))
  expect(row('Claude Code').textContent).toContain(
    `${message} You get it at claude.com/claude-code.`,
  )
  expect(row('Claude Code').textContent).not.toContain('Sign in by')
  expect(button('Check again').disabled).toBe(false)
  expect(sent.some(({ path }) => path.includes('claude-code/sign-in'))).toBe(false)
})

test('Check again asks the program afresh, also one that wasn’t there', async () => {
  const { now, sent } = open({
    state: 'not_installed',
    version: null,
    message: 'Not there.',
    signedIn: 'unknown',
  })
  const again = await screen.findByRole('button', { name: 'Check again' })
  now.claude = { signedIn: 'signed_in' }
  const before = sent.length
  fireEvent.click(again)
  await waitFor(() => expect(row('Claude Code').textContent).toContain('Signed in'))
  expect(sent.slice(before).some(({ path }) => path.includes('claude-code/sign-in'))).toBe(true)
})
