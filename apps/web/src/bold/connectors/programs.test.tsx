import type { ConnectorProgram, McpServer } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { connectorState } from './connector-model.ts'
import { useConnectors } from './connector-queries.ts'
import { ConnectorList } from './ConnectorList.tsx'
import { ConnectorPage } from './ConnectorPage.tsx'
import { isAnotherProgram, programChange, programDraftOf, programRequest } from './program-model.ts'

// Connectors that are programs on this computer (RT.R3-11): adding one, what a person approves, and changing it.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const VALUE = 'made-up value 1'
const digest = (letter: string) => letter.repeat(64)
const program = (over: Partial<ConnectorProgram> = {}): ConnectorProgram => ({
  ...{ command: 'npx', args: ['notes@1.2.3', '--root', '/srv/a b'], env: ['API_TOKEN'] },
  ...{ network: 'none', folders: [{ path: '/srv/notes', write: false }], source: null },
  ...{ fetches: { from: 'npm', name: 'notes', version: '1.2.3' }, code: { files: 42, bytes: 1_300_000 } }, // prettier-ignore
  ...{ state: 'approve', digest: digest('a'), running: false, problem: null, said: '' },
  ...{ changedAt: '2026-12-24T10:00:00.000Z', stored: false },
  ...over,
})
const notes = (over: Partial<ConnectorProgram> = {}): McpServer => ({
  ...{ id: 'notes', label: 'Notes', url: 'program://notes/1', local: true, auth: 'none' },
  ...{ headerName: null, hasSecret: false, agentIds: [], tools: [], program: program(over) },
})
function openPage(server: McpServer, answers: Parameters<typeof serve>[0] = {}) {
  const calls = serve({ 'GET mcp-servers': () => Response.json({ items: [server] }), ...answers })
  function Page() {
    const { data } = useConnectors()
    return data?.[0] ? (
      <ConnectorPage server={data[0]} agents={[agents[0]!]} onBack={() => {}} />
    ) : null
  }
  renderInRoom(<Page />)
  return calls
}
const set = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const panel = () => screen.findByRole('region', { name: /What it (?:would run|runs)/ })

test('a new one: a command, its words, values that are never kept, no network and no folder at first', async () => {
  let tries = 0
  const opened = vi.fn()
  const { by } = serve({
    'GET mcp-servers': () => Response.json({ items: [] }),
    'GET settings/connections': () => Response.json({ toolServers: [], messaging: [] }),
    'POST mcp-servers/programs': () =>
      ++tries === 1
        ? refusal('bad_program', 422, undefined, 'Fix the version.')
        : Response.json(notes({ state: 'fetch', code: null }), { status: 201 }),
  })
  renderInRoom(
    <ConnectorList agents={agents} own={agents} onOpen={opened} onOpenHermes={() => {}} />,
  )
  await screen.findByText('Gmail')
  fireEvent.click(button('Add your own'))
  fireEvent.click(button('A program on this computer'))
  set('Name', 'Notes')
  set('Command', 'npx')
  expect(screen.getByText(/fetches code from the internet/)).toBeDefined()
  expect(screen.queryByLabelText(/Folder with the program/)).toBeNull()
  set('Arguments, one on each line', 'notes@1.2.3\n--root\n/srv/a b\n')
  expect(field('No network').checked).toBe(true)
  fireEvent.click(button('Add a folder'))
  set('Folder 1', '/srv/notes')
  expect(field('May change files there').checked).toBe(false)
  fireEvent.click(button('Add a variable'))
  set('Name of variable 1', 'API_TOKEN')
  for (const round of [1, 2]) {
    set('Security password', 'right-secret')
    expect(button('Add program').disabled).toBe(true)
    set('Value of variable 1', VALUE)
    expect(button('Add program').disabled).toBe(false)
    fireEvent.click(button('Add program'))
    await waitFor(() => expect(by('POST')).toHaveLength(round))
    if (round === 1) {
      expect((await screen.findByRole('alert')).textContent).toBe('Fix the version.')
      expect(field('Value of variable 1').value).toBe('')
      expect(screen.getByText(/Enter the values again/)).toBeDefined()
    }
    for (const secret of [VALUE, 'right-secret'])
      expect(document.body.innerHTML).not.toContain(secret)
  }
  await waitFor(() => expect(opened).toHaveBeenCalledWith('notes'))
  expect(by('POST')[1]!.body).toEqual({
    ...{ id: 'notes', label: 'Notes', command: 'npx', args: ['notes@1.2.3', '--root', '/srv/a b'] },
    ...{ env: [{ name: 'API_TOKEN', value: VALUE }], network: 'none', password: 'right-secret' },
    folders: [{ path: '/srv/notes', write: false }],
  })
})

test('the page shows all that is approved; the yes goes with what stood there, and then it is tested', async () => {
  const ready = notes({ state: 'ready', running: true })
  const { by } = openPage(notes(), {
    'POST mcp-servers/notes/program/approve': () => Response.json(notes({ state: 'ready' })),
    'POST mcp-servers/notes/test': () => Response.json(ready),
  })
  const shown = await panel()
  for (const words of [
    'npx',
    'notes@1.2.3',
    '--root',
    '/srv/a b',
    'version 1.2.3, from npm',
    '42 files, 1.3 MB',
    'No network',
    '/srv/notes',
    '(only reads)',
    'API_TOKEN',
  ])
    // prettier-ignore
    expect(shown.textContent).toContain(words)
  expect(shown.dataset['protected']).toBeDefined()
  expect(screen.getByText('Waits for your approval')).toBeDefined()
  expect(screen.getByText(/They come when you approve the program/)).toBeDefined()
  expect(button('Test').disabled).toBe(true)
  expect(button('Approve and start').disabled).toBe(true)
  set('Security password', 'right-secret')
  fireEvent.click(button('Approve and start'))
  await screen.findByText('Approved and running.')
  expect(by('POST').map(({ path, body }) => [path, body])).toEqual([
    ['mcp-servers/notes/program/approve', { digest: digest('a'), password: 'right-secret' }],
    ['mcp-servers/notes/test', {}],
  ])
})

test('it changed under the person: the yes is refused, the new one is shown, and they look first', async () => {
  const newer = notes({ digest: digest('b'), args: ['notes@1.2.3', '--all'] })
  const { by } = openPage(notes(), {
    'POST mcp-servers/notes/program/approve': () =>
      refusal('conflict', 409, newer, 'This program changed.'),
  })
  await panel()
  set('Security password', 'right-secret')
  fireEvent.click(button('Approve and start'))
  await screen.findByText('--all')
  expect(screen.queryByLabelText('Security password')).toBeNull()
  expect(button('Approve and start').disabled).toBe(true)
  fireEvent.click(button('I looked at it'))
  set('Security password', 'right-secret')
  fireEvent.click(button('Approve and start'))
  await waitFor(() => expect(by('POST')).toHaveLength(2))
  expect(by('POST')[1]!.body).toMatchObject({ digest: digest('b') })
})

test('fetching is a step of its own, before the yes; what the program wrote is there', async () => {
  const { by } = openPage(notes({ state: 'fetch', code: null, said: 'npm: not found' }), {
    'POST mcp-servers/notes/program/fetch': () => Response.json(notes({ digest: digest('c') })),
  })
  const shown = await panel()
  expect(within(shown).queryByRole('button', { name: 'Approve and start' })).toBeNull()
  expect(shown.querySelector('pre')?.textContent).toBe('npm: not found')
  expect(within(shown).getByText('What was said while it was fetched')).toBeDefined()
  fireEvent.click(button('Fetch from npm'))
  await screen.findByRole('button', { name: 'Approve and start' })
  expect(by('POST')[0]!.body).toEqual({ digest: digest('a') })
})

test('a fetch that fails shows what was said meanwhile, at once', async () => {
  const before = notes({ state: 'fetch', code: null })
  let failed = false
  openPage(before, {
    'GET mcp-servers': () =>
      Response.json({ items: [failed ? notes({ state: 'fetch', code: null, said: 'npm: 404' }) : before] }), // prettier-ignore
    'POST mcp-servers/notes/program/fetch': () => {
      failed = true
      return refusal('mcp_error', 502, undefined, 'The package couldn’t be fetched.')
    },
  })
  await panel()
  fireEvent.click(button('Fetch from npm'))
  await screen.findByText('npm: 404')
  expect(screen.getByRole('alert').textContent).toContain('couldn’t be fetched')
  // Open: nobody has to look for it.
  expect(document.querySelector('details')!.open).toBe(true)
})

test('the page says all that it sees, and that code can come from the folders it was given', async () => {
  openPage(notes({ network: 'internet' }))
  const text = (await panel()).textContent
  expect(text).toMatch(/also load code from these folders/)
  expect(text).toMatch(/\/usr and \/etc/)
  expect(text).toMatch(/to the internet/)
  disposeRoomTest()
  openPage(notes({ folders: [] }))
  const none = (await panel()).textContent
  expect(none).not.toMatch(/sees only|empty folder|to the internet|load code/)
  expect(none).toMatch(/A folder of its own/)
})

test('what an earlier version stored stays only when the person ticks it', async () => {
  for (const keep of [false, true]) {
    const { by } = openPage(notes({ stored: true }), {
      'POST mcp-servers/notes/program/approve': () => Response.json(notes({ state: 'ready' })),
      'POST mcp-servers/notes/test': () => Response.json(notes({ state: 'ready' })),
    })
    await panel()
    expect(field('Keep what it stored').checked).toBe(false)
    if (keep) fireEvent.click(field('Keep what it stored'))
    set('Security password', 'right-secret')
    fireEvent.click(button('Approve and start'))
    await screen.findByText('Approved.')
    expect(by('POST')[0]!.body).toEqual({
      ...{ digest: digest('a'), password: 'right-secret' },
      ...(keep && { keep }),
    })
    disposeRoomTest()
  }
  openPage(notes())
  await panel()
  expect(screen.queryByLabelText('Keep what it stored')).toBeNull()
})

test('one that can’t be read says so and can only be removed', async () => {
  openPage(notes({ state: 'broken', command: '?', problem: 'Score can’t read it.' }))
  const shown = await panel()
  expect(shown.textContent).toBe('What it runsScore can’t read it.')
  expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
  expect(button('Test').disabled).toBe(true)
  expect(button('Remove').disabled).toBe(false)
  expect(screen.getByText('Not working')).toBeDefined()
})

test('changing only the name asks for no password; any other change does, and says what it ends', async () => {
  const { by } = openPage(notes({ state: 'ready' }), {
    'PATCH mcp-servers/notes': () => Response.json({ ...notes({ state: 'ready' }), label: 'New' }),
    'PUT mcp-servers/notes/program': () => Response.json(notes()),
  })
  await panel()
  fireEvent.click(button('Change'))
  set('Name', 'New')
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.click(button('Save'))
  await waitFor(() => expect(by('PATCH')[0]?.body).toEqual({ label: 'New' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Change' }))
  fireEvent.click(field('May change files there'))
  expect(screen.getByText(/you approve it again/)).toBeDefined()
  expect(field('Value of variable 1').placeholder).toBe('Stored. Empty: keep it')
  set('Security password', 'right-secret')
  fireEvent.click(button('Save'))
  await waitFor(() => expect(by('PUT')).toHaveLength(1))
  expect(by('PUT')[0]!.body).toMatchObject({
    ...{ env: [{ name: 'API_TOKEN' }], folders: [{ path: '/srv/notes', write: true }] },
  })
})

test('the chip says what a person has to do, or that it doesn’t work', () => {
  const chip = (over: Partial<ConnectorProgram>) => connectorState(notes(over)).text
  expect(chip({ state: 'fetch' })).toBe('Fetch it first')
  expect(chip({ state: 'approve' })).toBe('Waits for your approval')
  expect(chip({ state: 'ready', problem: 'It ended.' })).toBe('Not working')
  expect(chip({ state: 'ready' })).toBe('Not tested')
})

test('any program: the form says the same one back, and sees each change of it', () => {
  const word = fc.stringMatching(/^[a-z/][a-z0-9 @./-]{0,10}[a-z0-9]$/)
  const any = fc.record({
    command: fc.constantFrom('node', 'python3', 'npx', './run'),
    args: fc.array(word, { maxLength: 4 }),
    env: fc.uniqueArray(fc.stringMatching(/^[A-Z][A-Z_]{0,6}$/), { maxLength: 3 }),
    network: fc.constantFrom('none' as const, 'internet' as const),
    folders: fc.uniqueArray(fc.record({ path: fc.stringMatching(/^\/[a-z]{1,8}$/), write: fc.boolean() }), { maxLength: 3, selector: ({ path }) => path }), // prettier-ignore
  })
  fc.assert(
    fc.property(any, fc.boolean(), (over, copied) => {
      const source = copied && over.command !== 'npx' ? '/srv/source' : null
      const server = notes({ ...over, source })
      const draft = programDraftOf(server)
      expect(isAnotherProgram(server.program!, draft)).toBe(false)
      const back = programChange(draft, 'x')
      expect(back).toEqual({
        ...{ ...over, password: 'x', env: over.env.map((name) => ({ name })) },
        ...(source === null ? {} : { source }),
      })
      // A new one is never sent without its values.
      expect(programRequest(draft, 'x') === null).toBe(over.env.length > 0)
      for (const change of [
        { command: `${over.command}x` },
        { args: `${draft.args}\nmore` },
        { network: over.network === 'none' ? ('internet' as const) : ('none' as const) },
        { folders: [...draft.folders, { key: 9, path: '/other-one', write: false }] },
        { env: [...draft.env, { key: 9, name: 'NEW_ONE', value: 'v', stored: false }] },
      ])
        expect(isAnotherProgram(server.program!, { ...draft, ...change })).toBe(true)
    }),
  )
})
