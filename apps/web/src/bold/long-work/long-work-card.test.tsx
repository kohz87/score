import type { AgentDetail, FolderRules, GoalCommands, LongWorkSettings } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { button, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { phoneWords, rulesAllow, usedWords } from './long-work-model.ts'
import { LongWorkCard } from './LongWorkCard.tsx'

// Decision 245: the Long work card. Nothing is switched on or allowed there without the security password.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const rules: FolderRules = {
  ...{ folder: '/srv/example/shop', state: 'new', triedAt: null, instructions: ['AGENTS.md'] },
  ...{ before: ['tools/guard.py'], after: [], changed: [], tried: [], notes: [] },
}
const passed: FolderRules = {
  ...{ ...rules, state: 'passed', triedAt: '2026-12-28T08:00:00.000Z' },
  tried: [
    { command: 'cat .env.example', outcome: 'allowed', by: null, words: null },
    {
      ...{ command: 'git push --dry-run', outcome: 'refused', by: 'tools/guard.py' },
      words: 'Pushing needs the owner.',
    },
  ],
}
const start: LongWorkSettings = {
  ...{ offered: true, on: false, paused: false, background: true, mostAtOnce: 3, missing: [] },
  ...{ rules, commands: [], folders: ['/srv/example/shop'], listNote: null },
}
const agent = agents[1]! as AgentDetail
const PATH = 'coding-agents/builder/long-work'
function open(first: Partial<LongWorkSettings> = {}, answers: Parameters<typeof serve>[0] = {}) {
  let now = { ...start, ...first }
  let goals: GoalCommands = { commands: [], folders: start.folders }
  const change = (next: Partial<LongWorkSettings>) => Response.json((now = { ...now, ...next }))
  const server = serve({
    [`GET ${PATH}`]: () => Response.json(now),
    [`PUT ${PATH}`]: (body) => change({ on: (body as { on: boolean }).on }),
    [`PUT ${PATH}/background`]: (body) => change({ background: (body as { on: boolean }).on }),
    [`POST ${PATH}/try-rules`]: () => change({ rules: passed, paused: false }),
    [`POST ${PATH}/commands`]: (body) => {
      const { command, folder } = body as { command: string; folder: string }
      return change({ commands: [{ id: 'c1', command, folder, usedAt: null }] })
    },
    'GET coding-agents/builder/goal-commands': () => Response.json(goals),
    'POST coding-agents/builder/goal-commands': (body) => {
      const { command, folder, runs } = body as Omit<GoalCommands['commands'][number], 'id'>
      return Response.json((goals = { ...goals, commands: [{ id: 'g1', command, folder, runs }] }))
    },
    'DELETE coding-agents/builder/goal-commands/g1': () =>
      Response.json((goals = { ...goals, commands: [] })),
    [`DELETE ${PATH}/commands/c1`]: () => change({ commands: [] }),
    ...answers,
  })
  renderInRoom(<LongWorkCard agent={agent} />)
  return server
}
const toggle = async (name: string) => {
  const found = await screen.findByRole<HTMLInputElement>('switch', { name })
  await waitFor(() => expect(found.disabled).toBe(false))
  return found
}
const row = async (name: RegExp) => {
  const found = await screen.findByRole<HTMLButtonElement>('button', { name })
  await waitFor(() => expect(found.disabled).toBe(false))
  return found
}
const password = () => screen.getByLabelText('Security password')
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

test('on needs rules that were tried and passed, and the password; off is one press', async () => {
  const { by } = open()
  fireEvent.click(await toggle('No time limit'))
  const asks = screen.getByRole('dialog', { name: 'Let builder work without a time limit?' })
  expect(asks.textContent).toContain('This agent can reach what you can reach on this computer.')
  expect(asks.textContent).toContain('up to 3 at once')
  type(password(), 'made up')
  expect(button('Switch on').disabled).toBe(true)
  fireEvent.click(button('Try them'))
  await within(asks).findByText(/^Tried .*, passed$/)
  expect(button('Switch on').disabled).toBe(false)
  type(password(), '')
  expect(button('Switch on').disabled).toBe(true)
  fireEvent.submit(password().closest('form')!)
  expect(by('PUT')).toEqual([])
  type(password(), 'made up')
  fireEvent.click(button('Switch on'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect((await toggle('No time limit')).checked).toBe(true)
  fireEvent.click(await toggle('No time limit'))
  await waitFor(async () => expect((await toggle('No time limit')).checked).toBe(false))
  expect(by('PUT').map(({ body }) => body)).toEqual([
    { on: true, password: 'made up' },
    { on: false },
  ])
})

test('a wrong password is said in the window, and nothing changes', async () => {
  open({ rules: passed }, { [`PUT ${PATH}`]: () => refusal('wrong_password', 403) })
  fireEvent.click(await toggle('No time limit'))
  type(password(), 'made up')
  fireEvent.click(button('Switch on'))
  expect((await screen.findByRole('alert')).textContent).not.toBe('')
  expect((password() as HTMLInputElement).value).toBe('')
  expect((await toggle('No time limit')).checked).toBe(false)
})

test('what isn’t ready is said, with nothing to switch on', async () => {
  const missing = ['Long work isn’t there for Codex yet.']
  const { by } = open({ offered: false, missing })
  fireEvent.click(await toggle('No time limit'))
  const says = screen.getByRole('dialog', { name: 'builder can’t do long work yet' })
  expect(says.textContent).toContain(missing[0])
  expect(
    within(says)
      .getAllByRole('button')
      .map((one) => one.textContent),
  ).toEqual(['Close'])
  fireEvent.click(button('Close'))
  fireEvent.click(await row(/^Commands without asking/))
  expect(screen.getByRole('dialog').textContent).toContain(missing[0])
  expect(by('PUT')).toEqual([])
})

test('background commands: on takes the password, off doesn’t', async () => {
  const { by } = open({ on: true, rules: passed })
  fireEvent.click(await toggle('Background commands'))
  await waitFor(async () => expect((await toggle('Background commands')).checked).toBe(false))
  fireEvent.click(await toggle('Background commands'))
  expect(button('Switch on').disabled).toBe(true)
  type(password(), 'made up')
  fireEvent.click(button('Switch on'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(by('PUT').map(({ body }) => body)).toEqual([
    { on: false },
    { on: true, password: 'made up' },
  ])
})

test('a command is added with the password, says when it was used, and goes with one press', async () => {
  const { by } = open()
  fireEvent.click(await row(/^Commands without asking/))
  expect(screen.getByRole('dialog').textContent).toContain('Nothing yet. It asks you each time.')
  expect(screen.getByRole('dialog').textContent).toContain('push, merge, tags and releases')
  fireEvent.click(button('Add a command'))
  expect(screen.getByRole('dialog').textContent).toContain('The agent can change the code it runs')
  type(screen.getByLabelText('Command'), 'npm run check')
  expect(button('Add').disabled).toBe(true)
  type(password(), 'made up')
  fireEvent.click(button('Add'))
  await screen.findByText(/Not used yet/)
  expect(by('POST').at(-1)?.body).toEqual({
    ...{ command: 'npm run check', folder: '/srv/example/shop', password: 'made up' },
  })
  fireEvent.click(button('Remove npm run check'))
  await screen.findByText('Nothing yet. It asks you each time.')
})

test('the list for goals stands in the same window, takes the password too, and is another list', async () => {
  const { by } = open()
  fireEvent.click(await row(/^Commands without asking/))
  fireEvent.click(await screen.findByRole('button', { name: 'Add one for goals' }))
  const adds = screen.getByRole('dialog', { name: 'Add a command for goals' })
  expect(adds.textContent).toContain('Score runs such a command itself, with nobody asked')
  type(screen.getByLabelText('Command'), 'make test')
  expect(button('Add').disabled).toBe(true)
  type(password(), 'made up')
  fireEvent.click(button('Add'))
  const goals = await screen.findByRole('region', { name: 'For “Done when” of goals' })
  await within(goals).findByText('make test')
  expect(screen.getByText('Nothing yet. It asks you each time.')).toBeTruthy()
  expect(by('POST')).toMatchObject([
    {
      path: 'coding-agents/builder/goal-commands',
      body: {
        command: 'make test',
        folder: '/srv/example/shop',
        password: 'made up',
        runs: 'check',
      },
    },
  ])
  fireEvent.click(button('Remove make test for goals'))
  await within(goals).findByText('Nothing yet.')
})

test('what prepares a goal’s copy has a part of its own there', async () => {
  const { by } = open()
  fireEvent.click(await row(/^Commands without asking/))
  fireEvent.click(await screen.findByRole('button', { name: 'Add one before the start' }))
  expect(screen.getByRole('dialog', { name: 'Add a command before a goal starts' })).toBeTruthy()
  type(screen.getByLabelText('Command'), 'npm run db:generate')
  type(password(), 'made up')
  fireEvent.click(button('Add'))
  const start = await screen.findByRole('region', { name: 'Before a goal starts' })
  await within(start).findByText('npm run db:generate')
  expect(by('POST').at(-1)?.body).toMatchObject({ runs: 'start' })
  const others = screen.getByRole('region', { name: 'For “Done when” of goals' })
  expect(within(others).getByText('Nothing yet.')).toBeTruthy()
  expect(button('Remove npm run db:generate before the start')).toBeTruthy()
})

test('the folder’s window shows what a check said, and what it let through', async () => {
  open({
    rules: { ...passed, state: 'changed', changed: ['tools/guard.py'] },
    on: true,
    paused: true,
  })
  await screen.findByText('Paused')
  fireEvent.click(await row(/^Folder rules/))
  const shown = screen.getByRole('dialog', { name: 'Folder rules' })
  expect(shown.textContent).toContain('Different since they were tried: tools/guard.py.')
  fireEvent.click(button('Try them'))
  await within(shown).findByText(/^Tried .*, passed$/)
  expect(shown.textContent).toContain('Refused by tools/guard.py:\nPushing needs the owner.')
  expect(shown.textContent).toContain('cat .env.exampleNo check minded')
})

test('on a phone nothing can be switched or added, only looked at and taken away', async () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile' })
  const one = { id: 'c1', command: 'npm test', folder: '/srv/example/shop', usedAt: null }
  open({ on: true, rules: passed, commands: [one] })
  await screen.findByText('No time limit. It may run 1 command without asking.')
  expect(screen.queryByRole('switch')).toBeNull()
  fireEvent.click(button('Commands'))
  expect(screen.queryByRole('button', { name: 'Add a command' })).toBeNull()
  expect(button('Remove npm test')).toBeDefined()
})

test('property: on a phone it says On only when it is on and not paused', () => {
  const states = ['new', 'trying', 'passed', 'failed', 'none', 'changed'] as const
  fc.assert(
    fc.property(fc.boolean(), fc.constantFrom(...states), (on, state) => {
      const { value, says } = phoneWords(
        { on, paused: on && !rulesAllow(state), commands: [] },
        state,
      )
      expect(value === 'On').toBe(on && rulesAllow(state))
      expect(says).not.toBe('')
    }),
  )
  expect(usedWords(null)).toBe('Not used yet')
  expect(usedWords('2026-12-28T08:00:00Z', new Date('2026-12-28T09:00:00Z'))).toMatch(
    /^Used today \d\d:\d\d$/,
  )
})
