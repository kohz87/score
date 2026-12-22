import type { EngineChangePreview } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { coderDetail } from '../bold-team-fixtures.ts'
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
const preview = (over: Partial<EngineChangePreview> = {}) =>
  Response.json({ from: 'codex', to: 'score', blockers: [], instructions: null, ...over })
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
          { kind: 'schedule', id: 's1', label: 'Nightly check' },
          { kind: 'workflow', id: 'w1', label: 'Release' },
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
  ])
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
        instructions: { text: 'Kind and short.', bytes: 1536, limit: 32_768 },
      }),
    [`PUT ${PATH}`]: () =>
      ++tries === 1
        ? refusal('wrong_password', 403)
        : Response.json({
            engine: 'codex',
            reset: ['network', 'mcp_servers'],
            taken: [{ field: 'role', from: 'score' }],
          }),
  })
  expect(await screen.findByText('Kind and short.')).toBeDefined()
  expect(screen.getByText('1.5 KB of 32 KB')).toBeDefined()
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
    'Role: what it had on Score runtime counts now. The other one wasn’t kept.',
  ])
  expect(by('PUT')[1]!.body).toEqual({ engine: 'codex', confirm: true, password: 'right-secret' })
  fireEvent.click(button('Done'))
  expect(screen.queryByText('coder runs on Codex now')).toBeNull()
})

test('a blocker that appeared meanwhile replaces the button; nothing says the engine changed', async () => {
  open('score', {
    [`GET ${PATH}`]: () => preview({ from: 'score', to: 'codex' }),
    [`PUT ${PATH}`]: () =>
      refusal('engine_change_blocked', 409, [{ kind: 'run', id: 'r1', label: 'Fix the build' }]),
  })
  fireEvent.change(await screen.findByLabelText('Security password'), {
    target: { value: 'secret' },
  })
  fireEvent.click(button('Change the engine'))
  expect(await screen.findByRole('link', { name: 'Fix the build' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Change the engine' })).toBeNull()
  expect(screen.queryByText(/runs on Codex now/)).toBeNull()
})

test('a server without engine changes says so', async () => {
  open('codex', {})
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This agent can’t change its engine on this Score.',
  )
})
