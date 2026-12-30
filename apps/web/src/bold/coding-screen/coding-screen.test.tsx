import type { AgentDetail, GoalCommands, WorkApps } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { coder } from '../bold-team-fixtures.ts'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { appWords, putOf } from './app-model.ts'
import { CodingScreenCard } from './CodingScreenCard.tsx'

// Decisions 249 and 250: the Screen card of a coding agent, and how the app starts that it looks at.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const agent = agents[1]! as AgentDetail
const APP = 'coding-agents/builder/work-app'
const folder = '/srv/example/shop'
const none: WorkApps = { unready: null, needsPostgres: null, folders: [{ folder, app: null }] }
const app = {
  command: 'npm run dev',
  address: 'http://localhost:3000',
  values: ['DATA_FILE'],
  database: null,
}
const LIST = 'coding-agents/builder/goal-commands'
const some: WorkApps = { unready: null, needsPostgres: null, folders: [{ folder, app }] }

function open(browser: boolean, answers: Parameters<typeof serve>[0] = {}, apps = none) {
  let now = { ...coder, id: 'builder', browser }
  const server = serve({
    'GET coding-agents': () => Response.json({ items: [now] }),
    'PATCH coding-agents/builder': (body) => Response.json((now = { ...now, ...(body as object) })),
    [`GET ${APP}`]: () => Response.json(apps),
    [`PUT ${APP}`]: () => Response.json(some),
    [`DELETE ${APP}`]: () => Response.json(none),
    [`GET ${LIST}`]: () => Response.json({ commands: [], folders: [folder] }),
    ...answers,
  })
  renderInRoom(<CodingScreenCard agent={agent} />)
  return server
}
const toggle = async () => {
  const found = screen.getByRole<HTMLInputElement>('switch', { name: 'Browser' })
  await waitFor(() => expect(found.disabled).toBe(false))
  return found
}
const type = (into: HTMLElement, value: string) => fireEvent.change(into, { target: { value } })

test('off says little and asks for nothing; one press turns it on', async () => {
  const server = open(false)
  const browser = await toggle()
  expect(browser.checked).toBe(false)
  // Their place is kept, so that nothing moves when it is turned on.
  for (const name of [/^The app/, /^Before it starts/]) expect(button(name).disabled).toBe(true)
  const lines = document.querySelectorAll('.bold-cs button, .bold-cs p, .bold-cs a').length
  expect(server.sent.map(({ path }) => path)).not.toContain(APP)
  fireEvent.click(browser)
  await waitFor(() => expect(browser.checked).toBe(true))
  expect(server.by('PATCH')[0]?.body).toEqual({ browser: true })
  expect(await screen.findByText('The browser is on')).toBeTruthy()
  expect(await screen.findByText('Say how it starts')).toBeTruthy()
  expect(document.querySelectorAll('.bold-cs button, .bold-cs p, .bold-cs a').length).toBe(lines)
})

test('a desktop in the browser’s place is asked first, and the app is the same', async () => {
  const server = open(true, {}, some)
  await toggle()
  fireEvent.click(screen.getByRole('switch', { name: 'Desktop' }))
  expect(screen.getByRole('dialog').textContent).toContain('Only one can be on.')
  fireEvent.click(button('Use the desktop'))
  await waitFor(() => expect(server.by('PATCH')[0]?.body).toEqual({ desktop: true }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(await screen.findByText('The desktop is on')).toBeTruthy()
  expect(button(/^The app npm run dev/).disabled).toBe(false)
})

test('turning it off asks first', async () => {
  const server = open(true)
  fireEvent.click(await toggle())
  fireEvent.click(button('Keep it on'))
  expect(server.by('PATCH')).toEqual([])
  fireEvent.click(await toggle())
  fireEvent.click(button('Turn off'))
  await waitFor(() => expect(server.by('PATCH')).toHaveLength(1))
  await waitFor(async () => expect((await toggle()).checked).toBe(false))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('how the app starts is sent with the password; a value that is kept is never shown or sent', async () => {
  const server = open(true, {}, some)
  fireEvent.click(await screen.findByRole('button', { name: /The app npm run dev/ }))
  expect(field('Command').value).toBe('npm run dev')
  type(field('Command'), 'npm start')
  fireEvent.click(button('Add a value'))
  type(screen.getAllByLabelText('Name')[1]!, 'MODE')
  expect(button('Save').disabled).toBe(true)
  type(field('Value of MODE'), 'test')
  type(field(/password/i), 'made up')
  fireEvent.click(button('Save'))
  await waitFor(() => expect(server.by('PUT')).toHaveLength(1))
  expect(server.by('PUT')[0]?.body).toEqual({
    ...{ folder, command: 'npm start', address: app.address, password: 'made up' },
    values: [{ name: 'DATA_FILE' }, { name: 'MODE', value: 'test' }],
    database: null,
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('what was typed stays when the folder is changed afterwards; one that Score knows shows its own', async () => {
  const other = '/srv/example/site'
  const known = '/srv/example/known'
  const folders = [
    { folder, app: null },
    { folder: other, app: null },
    { folder: known, app },
  ]
  const server = open(true, {}, { ...none, folders })
  fireEvent.click(await screen.findByRole('button', { name: /1 of 3 folders/ }))
  type(field('Command'), 'npm start')
  type(field('Its address'), 'http://localhost:4000')
  const into = (path: string) => type(field('Folder'), path)
  const shown = () => [field('Command').value, field('Its address').value]
  into(known)
  expect(shown()).toEqual([app.command, app.address])
  into(folder)
  expect(shown()).toEqual(['npm start', 'http://localhost:4000'])
  into(other)
  expect(shown()).toEqual(['npm start', 'http://localhost:4000'])
  type(field(/password/i), 'made up')
  fireEvent.click(button('Save'))
  await waitFor(() => expect(server.by('PUT')).toHaveLength(1))
  expect(server.by('PUT')[0]?.body).toMatchObject({ folder: other, command: 'npm start' })
})

test('a database beside the app; what is missing on the computer is said', async () => {
  const server = open(true, {}, { ...some, needsPostgres: 'sudo apt install postgresql' })
  fireEvent.click(await screen.findByRole('button', { name: /The app npm run dev/ }))
  expect(screen.queryByText('sudo apt install postgresql')).toBeNull()
  fireEvent.click(screen.getByLabelText(/PostgreSQL/))
  expect(screen.getByText('sudo apt install postgresql')).toBeTruthy()
  type(field('The value that gets its address'), 'SHOP_DATABASE')
  type(field(/password/i), 'made up')
  fireEvent.click(button('Save'))
  await waitFor(() => expect(server.by('PUT')).toHaveLength(1))
  expect(server.by('PUT')[0]?.body).toMatchObject({ database: 'SHOP_DATABASE' })
})

test('what runs before the app is the project’s one list, with its own part here', async () => {
  let list: GoalCommands = {
    commands: [
      { id: 'c', command: 'npm test', folder, runs: 'check', known: true },
      { id: 'm', command: 'npm run migrate', folder, runs: 'app', known: true },
    ],
    folders: [folder],
  }
  const server = open(
    true,
    {
      [`GET ${LIST}`]: () => Response.json(list),
      [`POST ${LIST}`]: (body) => {
        const { command, runs } = body as GoalCommands['commands'][number]
        list = {
          ...list,
          commands: [...list.commands, { id: 's', command, folder, runs, known: true }],
        }
        return Response.json(list)
      },
    },
    some,
  )
  fireEvent.click(await screen.findByRole('button', { name: /Before it starts npm run migrate/ }))
  expect(screen.queryByText('npm test')).toBeNull()
  fireEvent.click(button('Add one before the app'))
  type(field('Command'), 'npm run seed')
  fireEvent.click(screen.getByLabelText(/Only with a new database/))
  type(field(/password/i), 'made up')
  fireEvent.click(button('Add'))
  expect(await screen.findByText(/only with a new database/)).toBeTruthy()
  expect(server.by('POST')[0]?.body).toEqual({
    ...{ command: 'npm run seed', folder, password: 'made up', runs: 'new' },
  })
  expect(button('Remove npm run seed before the app')).toBeTruthy()
  fireEvent.click(button('Close'))
  expect(await screen.findByRole('button', { name: /Before it starts 2 commands/ })).toBeTruthy()
})

test('LW-s-17: without a database, a command for a new one never runs, and both windows say so', async () => {
  const says = /this app has no database/
  const commands = [{ id: 's', command: 'npm run seed', folder, runs: 'new' as const, known: true }]
  const lists = { [`GET ${LIST}`]: () => Response.json({ commands, folders: [folder] }) }
  open(true, lists, some)
  fireEvent.click(await screen.findByRole('button', { name: /Before it starts npm run seed/ }))
  expect(await screen.findByText(says)).toBeTruthy()
  fireEvent.click(button('Add one before the app'))
  expect(screen.queryByText(says)).toBeNull()
  fireEvent.click(screen.getByLabelText(/Only with a new database/))
  expect(screen.getByText(says)).toBeTruthy()
  disposeRoomTest()
  const folders = [{ folder, app: { ...app, database: 'DATABASE_URL' } }]
  open(true, lists, { ...some, folders })
  fireEvent.click(await screen.findByRole('button', { name: /Before it starts npm run seed/ }))
  expect(await screen.findByText(/only with a new database/)).toBeTruthy()
  expect(screen.queryByText(says)).toBeNull()
  fireEvent.click(button('Add one before the app'))
  fireEvent.click(screen.getByLabelText(/Only with a new database/))
  expect(screen.queryByText(says)).toBeNull()
})

test('a refusal is said in the window, and the password is forgotten', async () => {
  open(true, { [`PUT ${APP}`]: () => refusal('unsupported', 422, undefined, 'Not this command.') })
  fireEvent.click(await screen.findByRole('button', { name: /Say how it starts/ }))
  type(field('Command'), 'sh x')
  type(field(/password/i), 'made up')
  fireEvent.click(button('Save'))
  expect((await screen.findByRole('alert')).textContent).toContain('Not this command.')
  expect(field(/password/i).value).toBe('')
})

test('on a phone it only says how it is', async () => {
  vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) Mobile' }) // prettier-ignore
  open(true)
  expect(await screen.findByText('On')).toBeTruthy()
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.getByText(/You can change this on a computer/)).toBeTruthy()
})

test('nothing half filled in is ever sent, and nothing that was typed is left out', () => {
  const value = fc.record({
    ...{ key: fc.nat(), name: fc.constantFrom('', ' ', 'A', 'B_2') },
    value: fc.constantFrom(null, '', 'x'),
  })
  fc.assert(
    fc.property(fc.constantFrom('', ' ', 'npm start'), fc.array(value), (command, values) => {
      const put = putOf({ command, address: 'http://localhost:3000', values, database: null }, folder, 'p') // prettier-ignore
      const half = values.some(({ name, value }) => (name.trim() === '') !== !value && (name.trim() === '' || value === '')) // prettier-ignore
      expect(put === null).toBe(command.trim() === '' || half)
      if (put) expect(put.values).toHaveLength(values.filter(({ name }) => name.trim()).length)
    }),
  )
  expect(appWords({ ...none, folders: [...some.folders, ...none.folders] }).short).toBe('1 of 2 folders') // prettier-ignore
})
