import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { FOLDER_RIGHTS, FOLDER_RIGHTS_SHORT, FOLDER_WARNING } from './agent-page/place-model.ts'
import { AddedView } from './BoldAddAgentAdded.tsx'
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

const agent = {
  ...{ id: 'helper', name: 'helper', role: '', effort: null, fallbacks: [] },
  persona: { text: '', revision: 0 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  ...{ sandbox: 'docker', network: false, workspace: null, screen: false },
}

test('a new agent has a folder of its own unless another or none is chosen (RT.U1-21a)', async () => {
  const problem = 'There is already something there.'
  const answers = [
    () => refusal('workspace_unavailable', 422, undefined, 'Score can’t use that folder.'),
    () => Response.json({ ...agent, workspace: '/data/helper', folderProblem: null }),
    () => Response.json({ ...agent, folderProblem: problem }),
    () => Response.json({ ...agent, folderProblem: null }),
  ]
  const { by } = serve({
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/models': () =>
      Response.json({ items: [{ model: 'small', label: 'Small', contextTokens: null }] }),
    'POST score-agents': () => answers.shift()!(),
  })
  const onAdded = open()
  await screen.findByRole('option', { name: 'Small' })
  fireEvent.change(field('Name'), { target: { value: 'helper' } })
  fireEvent.change(field('Model'), { target: { value: 'small' } })
  expect(
    screen.getByRole('option', { name: 'A new folder of its own', selected: true }),
  ).toBeDefined()
  fireEvent.change(field('Folder'), { target: { value: 'other' } })
  expect(button('Add agent').disabled).toBe(true)
  fireEvent.change(field('Path of the folder'), { target: { value: ' /home/you/site ' } })
  fireEvent.click(button('Add agent'))
  expect((await screen.findByRole('alert')).textContent).toBe('Score can’t use that folder.')
  for (const [choice, count] of [
    ['own', 1],
    ['own', 2],
    ['none', 3],
  ] as const) {
    fireEvent.change(field('Folder'), { target: { value: choice } })
    // Another draft: the name makes it one.
    fireEvent.change(field('Name'), { target: { value: `helper-${count}` } })
    fireEvent.click(button('Add agent'))
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(count))
  }
  const bodies = by('POST').map(({ body }) => body as { workspace?: string | null })
  expect(bodies.map(({ workspace }) => workspace)).toEqual([
    ...['/home/you/site', undefined, undefined, null],
  ])
  expect(onAdded.mock.calls.map(([one]) => (one as { folder?: object }).folder)).toEqual([
    ...[{ path: '/data/helper' }, { problem }, undefined],
  ])
})

test('before Add it says what the agent may do in its folder without asking (RT.U1-24a)', async () => {
  serve({
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/models': () => Response.json({ items: [] }),
    'GET workspaces': () =>
      Response.json({
        workspaces: [
          { id: 'w', name: 'Shared site', path: '/data/site', agentIds: [], roomIds: [] },
        ],
      }),
  })
  open()
  await screen.findByRole('option', { name: 'Shared site' })
  const said = () => screen.queryByRole('note')
  expect(said()!.textContent).toBe(FOLDER_RIGHTS)
  // Under the choice, before the button, and where no look can hide it.
  expect(said()!.hasAttribute('data-protected')).toBe(true)
  expect(
    said()!.compareDocumentPosition(button('Add agent')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  // A folder with something in it: its Git settings and scripts can be changed.
  for (const choice of ['/data/site', 'other']) {
    fireEvent.change(field('Folder'), { target: { value: choice } })
    expect(said()!.textContent).toBe(FOLDER_RIGHTS + FOLDER_WARNING)
  }
  fireEvent.change(field('Folder'), { target: { value: 'none' } })
  expect(said()).toBeNull()
})

test('the agent that was added says where its files are, or why it has no folder', () => {
  const added = {
    ...agent,
    another: true,
    style: agents[0]!.style,
    detail: 'Score runtime · small.',
  }
  const { rerender } = renderInRoom(
    <AddedView added={{ ...added, folder: { problem: 'It is taken.' } }} close={vi.fn()} />,
  )
  expect(
    screen.getByText(/It has no folder yet, so it can’t save files. It is taken./),
  ).toBeDefined()
  expect(screen.getByRole('link', { name: 'Where it works' }).getAttribute('href')).toBe(
    '/b/agents/helper#agent-where',
  )
  rerender(
    <MemoryRouter>
      <AddedView added={{ ...added, folder: { path: '/data/helper' } }} close={vi.fn()} />
    </MemoryRouter>,
  )
  expect(screen.getByText(/Its files are in/).textContent).toContain('/data/helper')
  expect(screen.getByText(FOLDER_RIGHTS_SHORT)).toBeDefined()
  expect(screen.getByRole('link', { name: 'Where it works' }).getAttribute('href')).toBe(
    '/b/agents/helper#agent-where',
  )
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
