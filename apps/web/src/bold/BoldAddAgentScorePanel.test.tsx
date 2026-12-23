import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ScoreAgentPanel } from './BoldAddAgentScorePanel.tsx'
import { DIRECT_CHATS_ONLY, scoreCan } from './engine-can-test-helpers.ts'
import { button, field, provider, refusal, serve } from './providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from './room/room-test-utils.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const open = () => {
  const onAdded = vi.fn()
  renderInRoom(
    <ScoreAgentPanel agents={agents} close={vi.fn()} onAdded={onAdded} onBusy={vi.fn()} />,
  )
  return onAdded
}

test('without an endpoint there is a way to make one, not an empty list', async () => {
  serve({ 'GET model-providers': () => Response.json({ items: [] }) })
  open()
  const link = await screen.findByRole('link', { name: 'Open Settings, Connections' })
  expect(link.getAttribute('href')).toBe('/b/settings/connections')
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add agent' })).toBeNull()
})

test('a Score agent is made with an endpoint and a model; a taken ID stands at the name', async () => {
  const made = {
    id: 'helper',
    name: 'helper',
    role: '',
    persona: { text: '', revision: 0 },
    instructions: { text: '', revision: 0 },
    model: { providerId: 'demo', model: 'small' },
    effort: null,
    fallbacks: [],
    sandbox: 'docker',
    network: false,
    workspace: null,
    screen: false,
  }
  const answers = [
    () => refusal('conflict'),
    () => Promise.reject(new TypeError('lost')),
    () => Response.json(made, { status: 201 }),
  ]
  const { by } = serve({
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/models': () =>
      Response.json({ items: [{ model: 'small', label: 'Small', contextTokens: null }] }),
    'POST score-agents': () => answers.shift()!(),
  })
  const onAdded = open()
  await screen.findByRole('option', { name: 'Small' })
  expect(screen.getByText('Its API key pays for each turn.')).toBeDefined()
  fireEvent.change(field('Name'), { target: { value: 'lead' } })
  expect(button('Add agent').disabled).toBe(true)
  fireEvent.change(field('Model'), { target: { value: 'small' } })
  fireEvent.click(button('Add agent'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/this ID exists already/)
  fireEvent.change(field('Name'), { target: { value: 'helper' } })
  fireEvent.click(button('Add agent'))
  expect(await screen.findByText(/didn’t answer/)).toBeDefined()
  fireEvent.click(button('Add agent'))
  await waitFor(() => expect(onAdded).toHaveBeenCalledOnce())
  expect(onAdded.mock.calls[0]![0]).toMatchObject({
    id: 'helper',
    detail: 'Score runtime · small.',
    another: true,
  })
  const sent = by('POST')
  expect(sent[2]!.body).toMatchObject({
    id: 'helper',
    model: { providerId: 'demo', model: 'small' },
  })
  // The lost answer is asked for again; another ID is another request.
  expect(sent[2]!.key).toBe(sent[1]!.key)
  expect(sent[1]!.key).not.toBe(sent[0]!.key)
})

describe('without rooms and steps', () => {
  scoreCan(DIRECT_CHATS_ONLY)
  test('it says that the agent has only direct chats', async () => {
    serve({
      'GET model-providers': () => Response.json({ items: [provider()] }),
      'GET model-providers/demo/models': () => Response.json({ items: [] }),
    })
    open()
    expect(
      await screen.findByText(
        'Direct chats only for now: it can’t join rooms, teams or jobs. Its API key pays for each turn.',
      ),
    ).toBeDefined()
  })
})
