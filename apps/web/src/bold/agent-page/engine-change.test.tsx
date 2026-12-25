import type { EngineChangePreview } from '@score/contract'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { coderDetail } from '../bold-team-fixtures.ts'
import { boldOneToOneLink, boldRunLink } from '../bold-links.ts'
import { button, field, provider, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import type { ChangeableEngine } from './engine-change-queries.ts'
import { EngineChange } from './EngineChange.tsx'

// Changing an agent between Codex and Score (RT.R3-16 part 5; the server's side is RT.R3-13).

// jsdom has no modal dialogs.
const proto = HTMLDialogElement.prototype as { showModal?: () => void }
const original = proto.showModal
beforeEach(() => {
  proto.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
})
afterEach(() => {
  if (original) proto.showModal = original
  else delete proto.showModal
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const PATH = 'agents/coder/engine'
const SEEN = 'a'.repeat(64)
const preview = (over: Partial<EngineChangePreview> = {}) =>
  Response.json({
    from: 'codex',
    to: 'score',
    blockers: [],
    instructions: null,
    access: null,
    ...over,
  })
function open(from: ChangeableEngine, answers: Parameters<typeof serve>[0]) {
  const server = serve({
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/models': () =>
      Response.json({ items: [{ model: 'small', label: 'Small', contextTokens: null }] }),
    ...answers,
  })
  renderInRoom(<EngineChange agent={coderDetail} from={from} />)
  fireEvent.change(field('Engine'), { target: { value: from === 'codex' ? 'score' : 'codex' } })
  return server
}

test('blockers are listed with their links, and nothing can be changed while there is one', async () => {
  const { by } = open('codex', {
    [`GET ${PATH}`]: () =>
      preview({
        blockers: [
          { kind: 'schedule', id: 's1', label: 'Nightly check', target: 'schedule' },
          { kind: 'workflow', id: 'w1', label: 'Release', target: 'workflow' },
          { kind: 'lead', id: 'r1', label: 'Site room', target: 'room' },
          { kind: 'room', id: 'd1', label: 'Its own chat', target: 'direct' },
          { kind: 'run', id: 'x1', label: 'Fix the build', target: 'run' },
          { kind: 'task', id: 't1', label: 'Write the news', target: 'task' },
          { kind: 'lead', id: 'j1', label: 'An old job', target: null },
        ],
      }),
  })
  const list = await screen.findByRole('list', { name: 'What blocks the change' })
  expect(
    within(list)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]),
  ).toEqual([
    ['Nightly check', '/b/workflows/scheduled'],
    ['Release', '/b/workflows/w1'],
    ['Site room', '/b?room=r1'],
    ['Its own chat', boldOneToOneLink('coder')],
    ['Fix the build', boldRunLink('x1')],
    ['Write the news', '/b/tasks/t1'],
  ])
  // No page shows it, so it is named without a link that would lead nowhere.
  expect(within(list).getByText(/An old job/)).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Change the engine' })).toBeNull()
  fireEvent.click(button('Cancel'))
  expect(field('Engine').value).toBe('codex')
  expect(by('PUT')).toEqual([])
})

test('to Codex: its text and size, a password, then what was reset and which side counted', async () => {
  let tries = 0
  const { by } = open('score', {
    [`GET ${PATH}`]: () =>
      preview({
        from: 'score',
        to: 'codex',
        instructions: { text: 'Kind and short.', bytes: 1536, limit: 32_768, digest: SEEN },
        access: 'read-only',
      }),
    [`PUT ${PATH}`]: () =>
      ++tries === 1
        ? refusal('wrong_password', 403)
        : Response.json({
            engine: 'codex',
            reset: ['network', 'mcp_servers'],
            taken: [{ field: 'role', from: 'score' }],
            screenOff: true,
          }),
  })
  expect(await screen.findByText('Kind and short.')).toBeDefined()
  expect(screen.getByText('1.5 KB of 32 KB')).toBeDefined()
  // The access it comes back with is said, never promised to be the strictest.
  expect(screen.getByText('only read')).toBeDefined()
  expect(button('Change the engine').disabled).toBe(true)
  for (const password of ['wrong-secret', 'right-secret']) {
    fireEvent.change(field('Security password'), { target: { value: password } })
    fireEvent.click(button('Change the engine'))
    await waitFor(() => expect(screen.queryByText('Changing…')).toBeNull())
    expect(document.body.innerHTML).not.toContain(password)
  }
  expect(await screen.findByText('coder runs on Codex now')).toBeDefined()
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'The network is off again.',
    'No connector is ticked any more.',
    'Its screen and browser are off again.',
    'Role: what it had on Score runtime counts now. The other one wasn’t kept.',
  ])
  expect(by('PUT')[1]!.body).toEqual({
    ...{ engine: 'codex', confirm: true, password: 'right-secret', instructionsDigest: SEEN },
  })
  fireEvent.click(button('Done'))
  expect(screen.queryByText('coder runs on Codex now')).toBeNull()
})

test.each([
  ['engine_change_blocked', { kind: 'schedule', id: 's1', label: 'Nightly', target: 'schedule' }],
  ['agent_busy', { kind: 'run', id: 'r1', label: 'Nightly', target: 'run' }],
])('a blocker that appeared meanwhile replaces the button: %s', async (code, blocker) => {
  // In the shape the server sends (engine-change-http.test.ts).
  open('score', {
    [`GET ${PATH}`]: () => preview({ from: 'score', to: 'codex' }),
    [`PUT ${PATH}`]: () => refusal(code, 409, { blockers: [blocker] }),
  })
  fireEvent.change(await screen.findByLabelText('Security password'), {
    target: { value: 'secret' },
  })
  fireEvent.click(button('Change the engine'))
  expect(await screen.findByRole('link', { name: 'Nightly' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Change the engine' })).toBeNull()
  expect(screen.queryByText(/runs on Codex now/)).toBeNull()
})

const withText = (text: string, digest: string, bytes = text.length) =>
  preview({
    from: 'score',
    to: 'codex',
    instructions: { text, bytes, limit: 32_768, digest },
    access: 'full',
  })

test('a text that changed is shown as it is now, and only that one can be confirmed', async () => {
  let reads = 0
  const { by } = open('score', {
    [`GET ${PATH}`]: () =>
      ++reads === 1 ? withText('Old words.', SEEN) : withText('New words.', 'b'.repeat(64)),
    [`PUT ${PATH}`]: () => refusal('instructions_changed', 409),
  })
  await screen.findByText('Old words.')
  for (const shown of [SEEN, 'b'.repeat(64)]) {
    fireEvent.change(field('Security password'), { target: { value: 'secret' } })
    fireEvent.click(button('Change the engine'))
    expect(await screen.findByText('New words.')).toBeDefined()
    expect(screen.getByRole('alert').textContent).toBe('(instructions_changed)')
    await waitFor(() => expect(by('PUT').at(-1)!.body).toMatchObject({ instructionsDigest: shown }))
    await waitFor(() => expect(screen.queryByText('Changing…')).toBeNull())
  }
  expect(screen.queryByText('Old words.')).toBeNull()
})

test('a text Codex would cut off is refused before a password is asked', async () => {
  open('score', { [`GET ${PATH}`]: () => withText('Long.', SEEN, 40_000) })
  expect((await screen.findByRole('alert')).textContent).toMatch(/Shorten them/)
  expect(screen.queryByLabelText('Security password')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Change the engine' })).toBeNull()
})

test('what came of it is shown although the page of the other engine took over before the answer', async () => {
  let answer: (response: Response) => void = () => {}
  serve({
    [`GET ${PATH}`]: () => preview({ from: 'score', to: 'codex' }),
    [`PUT ${PATH}`]: () => new Promise<Response>((resolve) => (answer = resolve)),
  })
  let swap = () => {}
  function Page() {
    const [from, setFrom] = useState<ChangeableEngine>('score')
    swap = () => setFrom('codex')
    // Two pages, so nothing of the first one's state is left.
    return <EngineChange key={from} agent={coderDetail} from={from} />
  }
  renderInRoom(<Page />)
  fireEvent.change(field('Engine'), { target: { value: 'codex' } })
  fireEvent.change(await screen.findByLabelText('Security password'), {
    target: { value: 'secret' },
  })
  fireEvent.click(button('Change the engine'))
  await screen.findByText('Changing…')
  act(() => swap())
  expect(screen.queryByRole('dialog')).toBeNull()
  answer(Response.json({ engine: 'codex', reset: ['network'], taken: [] }))
  expect(await screen.findByText('coder runs on Codex now')).toBeDefined()
  expect(screen.getByText('The network is off again.')).toBeDefined()
  fireEvent.click(button('Done'))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a server without engine changes says so', async () => {
  open('codex', {})
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This agent can’t change its engine on this Score.',
  )
})
