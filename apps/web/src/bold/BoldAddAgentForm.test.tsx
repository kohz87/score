import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import {
  chooseCodex,
  moreOptions,
  openAdd,
  opened,
  scoreAgent,
  type,
  where,
} from './add-agent-test-helpers.tsx'
import { FOLDER_RIGHTS, FOLDER_WARNING } from './agent-page/place-model.ts'
import { DIRECT_CHATS_ONLY, scoreCan } from './engine-can-test-helpers.ts'
import { button, field, provider, refusal } from './providers/providers-test-utils.tsx'
import { agents } from './room/room-test-utils.tsx'

// Add an agent (RT.CX-2): the one form, with Score's own engine.

const TAKEN = 'This name is taken. Choose another.'
const small = () => screen.findByRole('option', { name: 'Small' })

test('without an endpoint there is a way to make one, not an empty list', async () => {
  openAdd({ 'GET model-providers': () => Response.json({ items: [] }) })
  const link = await screen.findByRole('link', { name: 'Open Settings, Connections' })
  expect(link.getAttribute('href')).toBe('/b/settings/connections')
  expect(screen.queryByLabelText('Model')).toBeNull()
  type('Name', 'helper')
  expect(button('Add agent').disabled).toBe(true)
})

test('it asks for a name, what it does and an engine; the rest is closed', async () => {
  openAdd()
  await small()
  const dialog = screen.getByRole('dialog', { name: 'Add an agent' })
  expect([...dialog.querySelectorAll('.lab')].map((label) => label.textContent)).toEqual([
    ...['Name', 'What it does', 'Engine', 'Endpoint', 'Model'],
  ])
  expect(button('More options').getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(field('Name'))
  expect(dialog.textContent).not.toMatch(/Hermes/)
})

test('a new agent has a folder of its own unless another or none is chosen (RT.U1-21a)', async () => {
  for (const [choice, workspace] of [
    [null, undefined],
    ['none', null],
    ['other', '/home/you/site'],
  ] as const) {
    const { by, router } = openAdd({
      'POST score-agents': () => Response.json(scoreAgent('helper'), { status: 201 }),
    })
    await small()
    type('Name', 'helper')
    type('Model', 'small')
    if (choice) {
      moreOptions()
      type('Folder', choice)
    } else expect(screen.queryByLabelText('Folder')).toBeNull()
    if (workspace) {
      expect(button('Add agent').disabled).toBe(true)
      type('Path of the folder', ` ${workspace} `)
    }
    fireEvent.click(button('Add agent'))
    await opened(router, 'helper')
    expect((by('POST')[0]!.body as { workspace?: unknown }).workspace).toBe(workspace)
    cleanup()
  }
})

test('options open by themselves when the folder was refused, and stay open while it is mended', async () => {
  openAdd({
    'POST score-agents': () =>
      refusal('workspace_unavailable', 422, undefined, 'Score can’t use that folder.'),
  })
  await small()
  type('Name', 'helper')
  type('Model', 'small')
  moreOptions()
  type('Folder', 'other')
  type('Path of the folder', '/etc')
  moreOptions()
  expect(screen.queryByLabelText('Folder')).toBeNull()
  fireEvent.click(button('Add agent'))
  expect((await screen.findByRole('alert')).textContent).toBe('Score can’t use that folder.')
  expect(field('Path of the folder').value).toBe('/etc')
  type('Path of the folder', '/home/you/site')
  expect(field('Path of the folder').value).toBe('/home/you/site')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('before Add it says what the agent may do in its folder without asking (RT.U1-24a)', async () => {
  openAdd({
    'GET workspaces': () =>
      Response.json({
        workspaces: [
          { id: 'w', name: 'Shared site', path: '/data/site', agentIds: [], roomIds: [] },
        ],
      }),
  })
  const said = () => screen.queryByRole('note')
  // Also while the folder itself is out of sight, and where no look can hide it.
  await waitFor(() => expect(said()?.textContent).toBe(FOLDER_RIGHTS))
  expect(said()!.hasAttribute('data-protected')).toBe(true)
  expect(
    said()!.compareDocumentPosition(button('Add agent')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  moreOptions()
  await screen.findByRole('option', { name: 'Shared site' })
  // A folder with something in it: its Git settings and scripts can be changed.
  for (const choice of ['/data/site', 'other']) {
    type('Folder', choice)
    expect(said()!.textContent).toBe(FOLDER_RIGHTS + FOLDER_WARNING)
  }
  type('Folder', 'none')
  expect(said()).toBeNull()
})

test('Enter sends; the agent’s page opens with a notice said once, and Back is the team', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const { by, router } = openAdd({
    'POST score-agents': async () => {
      await held
      return Response.json(scoreAgent('helper'), { status: 201 })
    },
  })
  await small()
  type('Name', 'helper')
  type('Model', 'small')
  type('What it does', 'Writes posts')
  // Shift+Enter makes a new line and sends nothing.
  expect(fireEvent.keyDown(field('What it does'), { key: 'Enter', shiftKey: true })).toBe(true)
  expect(by('POST')).toHaveLength(0)
  expect(fireEvent.keyDown(field('What it does'), { key: 'Enter' })).toBe(false)
  await waitFor(() => expect(button('Adding…').disabled).toBe(true))
  release()
  await opened(router, 'helper')
  expect(by('POST')).toHaveLength(1)
  expect(by('POST')[0]!.body).toMatchObject({ id: 'helper', role: 'Writes posts' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('helper joined the team.')
  await waitFor(() => expect(where(router).state).toBeNull())
  await router.navigate(-1)
  expect([where(router).pathname, where(router).search]).toEqual(['/b/agents', ''])
})

test('a dialog closed while adding takes the person nowhere', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const { router, sent } = openAdd({
    'POST score-agents': async () => {
      await held
      return Response.json(scoreAgent('helper'), { status: 201 })
    },
  })
  await small()
  type('Name', 'helper')
  type('Model', 'small')
  fireEvent.click(button('Add agent'))
  await screen.findByRole('button', { name: 'Adding…' })
  fireEvent.click(button('Close'))
  fireEvent.click(button('Close anyway'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const before = sent.length
  release()
  await waitFor(() => expect(window.localStorage.getItem('score.add-agent.model')).toBeTruthy())
  expect(sent.length).toBeGreaterThanOrEqual(before)
  expect(where(router).pathname).toBe('/b/agents')
})

test('an agent whose folder couldn’t be made says so, and the way to mend it', async () => {
  const { router } = openAdd({
    'POST score-agents': () =>
      Response.json(scoreAgent('helper', { workspace: null, folderProblem: 'It is taken.' })),
  })
  await small()
  type('Name', 'helper')
  type('Model', 'small')
  fireEvent.click(button('Add agent'))
  await screen.findByRole('heading', { name: 'helper joined the team' })
  expect(
    screen.getByText('It has no folder yet, so it can’t save files. It is taken.'),
  ).toBeDefined()
  expect(where(router).pathname).toBe('/b/agents')
  expect(screen.getByRole('link', { name: 'Where it works' }).getAttribute('href')).toBe(
    '/b/agents/helper#agent-where',
  )
})

test('a taken name stands under the field; a lost answer is asked for again with the same key', async () => {
  const answers = [
    () => refusal('conflict'),
    () => Promise.reject(new TypeError('lost')),
    () => Response.json(scoreAgent('helper'), { status: 201 }),
  ]
  const { by, router } = openAdd({ 'POST score-agents': () => answers.shift()!() }, { agents })
  await small()
  expect(screen.getByText(/Its API key pays for each turn\./)).toBeDefined()
  type('Model', 'small')
  // One on the list is known before anything is sent, one that isn't by the server's answer.
  type('Name', 'lead')
  expect(screen.getByRole('alert').textContent).toBe(TAKEN)
  expect(field('Name').getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
  expect(button('Add agent').disabled).toBe(true)
  type('Name', 'gone')
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(button('Add agent'))
  expect((await screen.findByRole('alert')).textContent).toBe(TAKEN)
  type('Name', 'helper')
  fireEvent.click(button('Add agent'))
  expect(await screen.findByText(/didn’t answer/)).toBeDefined()
  fireEvent.click(button('Add agent'))
  await opened(router, 'helper')
  const sent = by('POST')
  expect(sent[2]!.body).toMatchObject({
    id: 'helper',
    model: { providerId: 'demo', model: 'small' },
  })
  // The lost answer is asked for again; another ID is another request.
  expect(sent[2]!.key).toBe(sent[1]!.key)
  expect(sent[1]!.key).not.toBe(sent[0]!.key)
})

test('the model used last is chosen already, while its endpoint is there', async () => {
  const post = {
    'POST score-agents': () => Response.json(scoreAgent('helper'), { status: 201 }),
  }
  const first = openAdd(post)
  await small()
  type('Name', 'helper')
  type('Model', 'small')
  fireEvent.click(button('Add agent'))
  await opened(first.router, 'helper')
  cleanup()
  openAdd(post)
  await small()
  expect(field('Model').value).toBe('small')
  type('Name', 'second')
  expect(button('Add agent').disabled).toBe(false)
  cleanup()
  openAdd({
    'GET model-providers': () => Response.json({ items: [provider({ id: 'other' })] }),
    'GET model-providers/other/models': () => Response.json({ items: [] }),
  })
  await waitFor(() => expect(field('Endpoint').value).toBe('other'))
  expect(field('Model').value).toBe('')
})

test('another engine keeps what was typed, and each keeps its own choices', async () => {
  openAdd()
  await small()
  type('Name', 'helper')
  type('What it does', 'Writes posts')
  type('Model', 'small')
  moreOptions()
  type('Folder', 'other')
  type('Path of the folder', '/home/you/site')
  await chooseCodex()
  expect([field('Name').value, field('What it does').value]).toEqual(['helper', 'Writes posts'])
  type('Folder', '/home/you/code')
  type('Engine', 'score')
  expect(field('Model').value).toBe('small')
  expect(field('Path of the folder').value).toBe('/home/you/site')
  await chooseCodex()
  expect(field('Folder').value).toBe('/home/you/code')
})

test('what it does may be longer for Codex than for the Score runtime, and that is said', async () => {
  openAdd()
  await small()
  type('Name', 'helper')
  type('Model', 'small')
  type('What it does', 'x'.repeat(201))
  expect(screen.getByRole('alert').textContent).toMatch(/up to 200 characters/)
  expect(button('Add agent').disabled).toBe(true)
  await chooseCodex()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('Hermes and its profiles are offered only while there is one', async () => {
  openAdd({}, { hermes: true })
  const link = await screen.findByRole('button', { name: 'Bring in a Hermes profile' })
  const engines = () =>
    within(field('Engine'))
      .getAllByRole('option')
      .map(({ textContent }) => textContent)
  expect(engines()).toEqual(['Score runtime', 'Codex', 'Hermes'])
  type('Name', 'helper')
  fireEvent.click(link)
  expect(screen.getByRole('heading', { name: 'Bring in a Hermes profile' })).toBeDefined()
  fireEvent.click(button('Back'))
  expect(field('Name').value).toBe('helper')
  cleanup()
  openAdd()
  await small()
  expect(engines()).toEqual(['Score runtime', 'Codex'])
  expect(screen.queryByRole('button', { name: 'Bring in a Hermes profile' })).toBeNull()
})

describe('without rooms and steps', () => {
  scoreCan(DIRECT_CHATS_ONLY)
  test('it says that the agent has only direct chats', async () => {
    openAdd()
    expect(
      await screen.findByText(
        'Direct chats only for now: it can’t join rooms, teams or jobs. Its API key pays for each turn.',
      ),
    ).toBeDefined()
  })
})
