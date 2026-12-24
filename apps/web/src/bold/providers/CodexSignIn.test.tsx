import type { CodingSignIn } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { codexAgent } from '../add-agent-test-helpers.tsx'
import { CodexSignIn } from './CodexSignIn.tsx'
import { EnginesCard } from './EnginesCard.tsx'
import { button, field, refusal, serve } from './providers-test-utils.tsx'
import { OUTCOME_TEXT, signInState, validFor } from './sign-in-model.ts'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const PATH = 'coding-agents/runtimes/codex/sign-in'
const ID = '11111111-1111-4111-8111-111111111111'
const waiting: CodingSignIn = {
  status: 'signed_out',
  run: {
    id: ID,
    state: 'waiting',
    address: 'https://auth.openai.com/codex/device',
    code: 'TEST-00000',
    secondsLeft: 840,
  },
}
const program = (runtime: string, label: string, over: object = {}) => ({
  runtime,
  label,
  state: 'ready',
  version: '0.160.1',
  testedVersions: ['0.160.1'],
  quota: '',
  message: null,
  unverifiedPermissions: [],
  warning: null,
  ...over,
})
const rows = () => screen.getAllByRole('row').map((row) => row.textContent)

test.each([
  ['signed_in', 'Signed in'],
  ['signed_out', 'Not signed in'],
  ['unknown', 'Couldn’t check'],
] as const)('Engines says of a Codex that is %s: %s', async (status, text) => {
  serve({
    'GET model-providers': () => Response.json({ items: [] }),
    [`GET ${PATH}`]: () => Response.json({ status, run: null }),
    'GET coding-agents/runtimes': () =>
      Response.json({ items: [program('codex', 'Codex'), program('claude-code', 'Claude Code')] }),
  })
  renderInRoom(<EnginesCard />)
  await waitFor(() =>
    expect(rows()).toEqual([
      'EngineHow it signs inStatus',
      'Score runtimeAPI keys belowNeeds an endpoint',
      `CodexSign in with ChatGPT, inside Codex${text}`,
      // Its own state, not that of Codex: here nobody could tell.
      expect.stringMatching(/^Claude Code.*Couldn’t check$/),
      expect.stringMatching(/^HermesCurrent engine, while the move happens/),
    ]),
  )
  expect(screen.queryAllByRole('button', { name: 'Sign in with ChatGPT' })).toHaveLength(
    status === 'signed_in' ? 0 : 1,
  )
})

test('a Codex that isn’t installed is not asked, and a newer version is ready', async () => {
  let items = [program('codex', 'Codex', { state: 'not_installed', version: null })]
  const { sent } = serve({
    'GET model-providers': () => Response.json({ items: [] }),
    [`GET ${PATH}`]: () => Response.json({ status: 'signed_in', run: null }),
    'GET coding-agents/runtimes': () => Response.json({ items }),
  })
  const first = renderInRoom(<EnginesCard />)
  await screen.findByText('Not installed')
  expect(sent.some(({ path }) => path === PATH)).toBe(false)
  first.unmount()
  disposeRoomTest()
  items = [program('codex', 'Codex', { state: 'untested_version', version: '0.170.0' })]
  renderInRoom(<EnginesCard />)
  expect(await screen.findByText('Ready, newer than tested')).toBeDefined()
  expect(screen.queryByText(/0\.170\.0/)).toBeNull()
})

test('Engines says what the check found in a newer Codex, from an agent on that very version', async () => {
  const newer = { state: 'untested_version', version: '0.170.0' }
  const problem = 'Codex 0.170.0 dropped --sandbox.'
  let version = '0.170.0'
  serve({
    'GET model-providers': () => Response.json({ items: [] }),
    [`GET ${PATH}`]: () => Response.json({ status: 'signed_in', run: null }),
    'GET coding-agents/runtimes': () =>
      Response.json({ items: [program('codex', 'Codex', newer)] }),
    'GET coding-agents': () =>
      Response.json({ items: [codexAgent('old', { ...newer, version, problem })] }),
  })
  const first = renderInRoom(<EnginesCard />)
  expect(await screen.findByText(problem)).toBeDefined()
  expect(screen.getByText('Can’t run')).toBeDefined()
  first.unmount()
  disposeRoomTest()
  // What was found in another version says nothing about this one.
  version = '0.165.0'
  renderInRoom(<EnginesCard />)
  expect(await screen.findByText('Ready, newer than tested')).toBeDefined()
  expect(screen.queryByText(problem)).toBeNull()
})

test('the way through: password, code, Cancel; the form around it is never sent', async () => {
  let now: CodingSignIn = { status: 'signed_out', run: null }
  const { by } = serve({
    [`GET ${PATH}`]: () => Response.json(now),
    [`POST ${PATH}`]: (body) => {
      if ((body as { password: string }).password !== 'right one')
        return refusal('wrong_password', 403, undefined, 'That isn’t the security password.')
      now = waiting
      return Response.json(now, { status: 202 })
    },
    [`DELETE ${PATH}/${ID}`]: () => {
      now = { status: 'signed_out', run: { id: ID, state: 'ended', outcome: 'cancelled' } }
      return Response.json(now)
    },
  })
  const submit = vi.fn((event: React.FormEvent) => event.preventDefault())
  const { container } = renderInRoom(
    <form onSubmit={submit}>
      <CodexSignIn />
    </form>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in with ChatGPT' }))
  expect(document.activeElement).toBe(field('Security password'))
  expect(button('Get a code').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'wrong one' } })
  expect(fireEvent.keyDown(field('Security password'), { key: 'Enter' })).toBe(false)
  expect((await screen.findByRole('alert')).textContent).toContain('isn’t the security password')
  expect(field('Security password').value).toBe('')
  fireEvent.change(field('Security password'), { target: { value: 'right one' } })
  expect(container.innerHTML).not.toContain('right one')
  fireEvent.click(button('Get a code'))

  const link = await screen.findByRole<HTMLAnchorElement>('link', { name: /auth\.openai\.com/ })
  expect([link.href, link.target, link.rel]).toEqual([
    'https://auth.openai.com/codex/device',
    '_blank',
    'noopener noreferrer',
  ])
  expect(screen.getByLabelText('One-time code').textContent).toBe('TEST-00000')
  expect(screen.getByText(/valid for about 14 minutes/)).toBeDefined()
  const writeText = vi.fn(async () => undefined)
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  fireEvent.click(button('Copy'))
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeDefined()
  expect(writeText).toHaveBeenCalledWith('TEST-00000')

  fireEvent.click(button('Cancel'))
  expect(await screen.findByText(/The sign-in was cancelled\./)).toBeDefined()
  expect(container.textContent).not.toContain('TEST-00000')
  expect(by('DELETE')).toHaveLength(1)
  expect(submit).not.toHaveBeenCalled()
})

test('a window opened later finds the running sign-in and hears its end', async () => {
  let now = waiting
  serve({ [`GET ${PATH}`]: () => Response.json(now) })
  renderInRoom(<CodexSignIn />)
  expect(await screen.findByText('TEST-00000')).toBeDefined()
  now = { status: 'signed_in', run: { id: ID, state: 'ended', outcome: 'signed_in' } }
  expect(await screen.findByText('Codex is signed in.', {}, { timeout: 5000 })).toBeDefined()
  expect(screen.queryByText('TEST-00000')).toBeNull()
})

test('an answer with another address is not shown at all', async () => {
  const run = { ...waiting.run, address: 'https://auth.openai.com.example.com/codex/device' }
  serve({ [`GET ${PATH}`]: () => Response.json({ status: 'signed_out', run }) })
  renderInRoom(<CodexSignIn />)
  expect(await screen.findByText(/couldn’t check whether Codex is signed in/)).toBeDefined()
  expect(screen.queryByRole('link')).toBeNull()
})

test('without a security password it says where to set one', async () => {
  serve({
    [`GET ${PATH}`]: () => Response.json({ status: 'signed_out', run: null }),
    [`POST ${PATH}`]: () =>
      refusal('password_not_set', 409, undefined, 'Set a security password in Settings first.'),
  })
  renderInRoom(<CodexSignIn />)
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in with ChatGPT' }))
  fireEvent.change(field('Security password'), { target: { value: 'anything' } })
  fireEvent.click(button('Get a code'))
  const link = await screen.findByRole<HTMLAnchorElement>('link', { name: /security/ })
  expect(link.getAttribute('href')).toBe('/b/settings/security')
})

test('the words: a refusal says what to do, and no time is shown as more than there is', () => {
  expect(OUTCOME_TEXT.refused).toMatch(/security settings.*admin/)
  expect(OUTCOME_TEXT.unrecognised).toBe(
    'Codex answered in a way Score doesn’t know. Sign in with codex login in a terminal.',
  )
  expect(signInState({ state: 'ready' }, waiting, false).text).toBe('Signing in…')
  expect(validFor(null)).toBeNull()
  fc.assert(
    fc.property(fc.integer({ min: 61, max: 6000 }), (seconds) => {
      const minutes = Number(/\d+/.exec(validFor(seconds)!)![0])
      expect(minutes * 60 - seconds).toBeLessThan(60)
      expect(minutes * 60).toBeGreaterThanOrEqual(seconds)
    }),
  )
})
