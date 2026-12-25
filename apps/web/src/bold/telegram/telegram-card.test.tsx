import type { TelegramSetting } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, reader, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { TelegramCard } from './TelegramCard.tsx'

// The card "Telegram" in Settings › Connections (RT.U5-2).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const TOKEN = '123456789:made-up-token-of-nobody-at-all-00000'
const CODE = 'AbCdEfGhIjKlMnOpQrStUv'
const SAM = { id: 4711, name: 'Sam' }
const none: TelegramSetting = {
  ...{ bot: null, last4: null, keyLost: false, trouble: null, person: null, asks: null },
  ...{
    codeUntil: null,
    bareStart: false,
    roomId: null,
    goesTo: null,
    chats: [],
    send: 'answers',
    approvals: false,
  },
  ...{ agentsWrite: true, writers: [] },
  ...{ strangers: 0, queued: 0 },
}
const connected: TelegramSetting = {
  ...none,
  ...{ bot: { username: 'my_score_bot', name: 'My Score' }, last4: '0000' },
  chats: [
    { roomId: 'dm-builder', name: 'Builder', agent: true },
    { roomId: 'garden', name: 'Garden', agent: false },
  ],
}
const linked = { ...connected, person: SAM }

/** The setting is what the last change made of it. */
function open(first: TelegramSetting, changes: Record<string, Partial<TelegramSetting>> = {}) {
  let now = first
  const server = serve({
    'GET settings/telegram': () => Response.json(now),
    'GET model-providers/key-readers': () => Response.json({ items: [reader('builder')] }),
    ...Object.fromEntries(
      Object.entries(changes).map(([route, change]) => [
        route,
        () => Response.json((now = { ...now, ...change })),
      ]),
    ),
    'POST settings/telegram/link': () => {
      const until = new Date(Date.now() + 600_000).toISOString()
      now = { ...now, codeUntil: until }
      return Response.json({ url: `https://t.me/my_score_bot?start=${CODE}`, code: CODE, until })
    },
  })
  renderInRoom(<TelegramCard />)
  return {
    ...server,
    then: (change: Partial<TelegramSetting>) => void (now = { ...now, ...change }),
  }
}
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const last = (server: ReturnType<typeof open>) =>
  server.sent.filter(({ method }) => method !== 'GET').at(-1)

test('a token goes there with the password and the readers agreed to, and is not on the page after', async () => {
  const server = open(none, { 'PUT settings/telegram/key': connected })
  fireEvent.click(await screen.findByRole('button', { name: 'Add token' }))
  type('Token', TOKEN)
  type('Security password', 'made-up')
  fireEvent.click(await screen.findByLabelText('I accept that'))
  fireEvent.click(button('Save token'))
  expect(await screen.findByText('My Score')).toBeDefined()
  expect(screen.getByText(/@my_score_bot/).parentElement?.textContent).toContain('Token …0000')
  expect(last(server)?.body).toEqual({
    ...{ key: TOKEN, password: 'made-up', acceptReaders: ['builder'] },
  })
  expect(document.body.innerHTML).not.toContain(TOKEN)
  expect(screen.getAllByText(/It isn’t end-to-end encrypted/)).toHaveLength(1)
})

test('the code is shown, who sent it is asked about with name and number, and only a yes with the password links', async () => {
  const server = open(connected, {
    'POST settings/telegram/link/confirm': { ...linked, asks: null },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Link my Telegram' }))
  const link = await screen.findByRole<HTMLAnchorElement>('link', { name: /Open the bot/ })
  expect(link.href).toBe(`https://t.me/my_score_bot?start=${CODE}`)
  expect(screen.getByText(`/start ${CODE}`)).toBeDefined()
  server.then({ asks: SAM, codeUntil: null })
  // The card looks by itself.
  const ask = await screen.findByRole(
    'form',
    { name: 'Link this Telegram account' },
    { timeout: 4000 },
  )
  expect(ask.textContent).toContain('Number 4711 sent the code, with the name “Sam”. Is this you?')
  const yes = within(ask).getByRole<HTMLButtonElement>('button', { name: 'Yes, that’s me' })
  expect(yes.disabled).toBe(true)
  type('Security password', 'made-up')
  fireEvent.click(yes)
  expect(await screen.findByText(/Nobody else can write to your agents there/)).toBeDefined()
  expect(last(server)?.body).toEqual({ userId: 4711, password: 'made-up' })
})

test('a name can’t pass itself off as a number', async () => {
  const odd = { id: 6666, name: 'Sam, number 4711' }
  open({ ...connected, asks: odd })
  const ask = await screen.findByRole('form', { name: 'Link this Telegram account' })
  expect(ask.textContent).toContain('Number 6666 sent the code, with the name “Sam, number 4711”.')
  disposeRoomTest()
  open({ ...connected, person: odd })
  const line = await screen.findByText(/Nobody else can write/)
  expect(line.textContent).toContain('Linked with number 6666, “Sam, number 4711”.')
})

test('Start without the link: the card says to use the link', async () => {
  const words = /pressed Start without the link/
  open({ ...connected, codeUntil: new Date(Date.now() + 600_000).toISOString(), bareStart: true })
  expect(await screen.findByText(words)).toBeDefined()
  disposeRoomTest()
  open(connected)
  await screen.findByRole('button', { name: 'Link my Telegram' })
  expect(screen.queryByText(words)).toBeNull()
})

test('"Not me" says so to the server, and nobody is linked', async () => {
  const server = open(
    { ...connected, asks: SAM },
    { 'DELETE settings/telegram/link/asked': { asks: null } },
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Not me' }))
  expect(await screen.findByRole('button', { name: 'Link my Telegram' })).toBeDefined()
  expect(last(server)?.path).toBe('settings/telegram/link/asked')
})

test('where messages go and what comes back are one choice each', async () => {
  const server = open(linked, {
    'PUT settings/telegram': { roomId: 'garden', goesTo: 'garden', send: 'done' },
  })
  const chat = await screen.findByLabelText<HTMLSelectElement>('My messages go to')
  expect(chat.selectedOptions[0]?.text).toBe('Choose a chat')
  fireEvent.change(chat, { target: { value: 'garden' } })
  await waitFor(() => expect(chat.value).toBe('garden'))
  expect(last(server)?.body).toEqual({ roomId: 'garden' })
  fireEvent.change(screen.getByLabelText('Score sends me'), { target: { value: 'waiting' } })
  await waitFor(() => expect(last(server)?.body).toEqual({ send: 'waiting' }))
})

test('answering approvals there needs the password, turning it off doesn’t', async () => {
  const server = open(linked, { 'PUT settings/telegram/approvals': { approvals: true } })
  const box = await screen.findByRole<HTMLInputElement>('switch', { name: /^Answer/ })
  fireEvent.click(box)
  // Not on before the server says so.
  expect(box.checked).toBe(false)
  expect(server.sent.every(({ method }) => method === 'GET')).toBe(true)
  type('Security password', 'made-up')
  fireEvent.click(button('Turn on'))
  await screen.findByText(/comes there whole, with Approve and Don’t/)
  expect(last(server)?.body).toEqual({ on: true, password: 'made-up' })
  fireEvent.click(box)
  await waitFor(() => expect(last(server)?.body).toEqual({ on: false }))
})

test('a wrong password is said, and typed anew', async () => {
  const server = open(linked)
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))
  // No route answers as the server would for a wrong one.
  vi.stubGlobal('fetch', async () => refusal('wrong_password', 403))
  type('Security password', 'other')
  fireEvent.click(within(screen.getByRole('form')).getByRole('button', { name: 'Disconnect' }))
  expect((await screen.findByRole('alert')).textContent).toBe('That isn’t the security password.')
  expect(field('Security password').value).toBe('')
  expect(server.sent.every(({ method }) => method === 'GET')).toBe(true)
})

test('each trouble has its sentence; what Score tries by itself has no button', async () => {
  for (const [trouble, words, tries] of [
    ['webhook', /leaves the webhook alone.*2 messages wait/, false],
    ['refused', /Telegram refuses what Score asks/, false],
    ['blocked', /You blocked the bot/, false],
    ['unreached', /goes on trying/, true],
  ] as const) {
    open({ ...linked, trouble, queued: 2, strangers: 3 })
    expect((await screen.findByRole('alert')).textContent).toMatch(words)
    expect(screen.queryByRole('button', { name: 'Try again' }) === null).toBe(tries)
    expect(screen.getByText(/3 messages from others or from groups/)).toBeDefined()
    disposeRoomTest()
  }
})

test('agents may write to the person: a switch, and under it the agents that may', async () => {
  const writers = [
    { agentId: 'lead', name: 'Lead', may: true },
    { agentId: 'builder', name: 'Builder', may: false },
  ]
  const server = open({ ...linked, writers }, { 'PUT settings/telegram': { agentsWrite: false } })
  const lead = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Lead' })
  const builder = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Builder' })
  expect([lead.checked, builder.checked]).toEqual([true, false])
  const toggle = screen.getByRole<HTMLInputElement>('switch', { name: 'Agents may write to me' })
  expect(toggle.checked).toBe(true)
  // Whoever may write to the person is theirs to see: no custom look hides it.
  expect(toggle.closest('[data-protected]')).not.toBeNull()
  fireEvent.click(builder)
  await waitFor(() =>
    expect(last(server)?.body).toEqual({ writer: { agentId: 'builder', may: true } }),
  )
  await waitFor(() => expect(toggle.checked).toBe(false))
  // Off: the list has nothing to say.
  expect(screen.queryByRole('checkbox', { name: 'Lead' })).toBeNull()
  await waitFor(() => expect(toggle.disabled).toBe(false))
  fireEvent.click(toggle)
  await waitFor(() => expect(last(server)?.body).toEqual({ agentsWrite: true }))
})
