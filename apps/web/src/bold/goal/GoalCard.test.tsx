import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import { atWork, button, madeUpGoal, openChat, refusal } from './goal-test-helpers.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const text = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Goal' })
const write = async (words: string) => {
  const field = await text()
  fireEvent.change(field, { target: { value: words, selectionStart: words.length } })
  return field
}
const offers = madeUpGoal().offers

test('the card is kept while it is written on, and starts as it is read', async () => {
  const { sent } = openChat(madeUpGoal())
  await write('Tidy both lists')
  fireEvent.click(button('Start'))
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[0]).toMatchObject({ path: '', body: { version: 1, orders: { text: 'Tidy both lists' } } }) // prettier-ignore
  expect(sent[1]).toEqual({ path: '/start', body: { version: 2 } })
  // Then it says what it is, and nothing on it can be written any more.
  expect(await screen.findByText('Starts soon')).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: 'Goal' })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }))
})

test('words are kept by themselves, once for a pause, and stay when the server tells of its own change', async () => {
  const { sent } = openChat(madeUpGoal())
  await write('One')
  const field = await write('One two')
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]!.body.orders!.text).toBe('One two')
  await write('One two three')
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]!.body.version).toBe(2)
  expect(field.value).toBe('One two three')
})

test('without a runner there is no Start, and the card says so', async () => {
  const noStart = 'This Score can’t start long work yet. The goal is kept here.'
  openChat(madeUpGoal({ offers: { ...offers, noStart, draft: false } }))
  expect(await screen.findByText(noStart)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Draft it for me' })).toBeNull()
  fireEvent.click(button('Discard'))
  expect(await screen.findByText('You discarded this goal.')).toBeTruthy()
})

test('what is missing is said beside its field, and nothing is started', async () => {
  const { sent } = openChat(madeUpGoal())
  const field = await write(' ')
  fireEvent.click(button('Start'))
  expect(screen.getByRole('alert').textContent).toBe('Write what you want.')
  expect(document.activeElement).toBe(field)
  await write('Tidy')
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.change(screen.getByRole('spinbutton', { name: /Rounds/ }), { target: { value: '0' } })
  fireEvent.click(button('Start'))
  expect(screen.getByRole('alert').textContent).toBe('Type a number from 1 to 999.')
  expect(sent.some(({ path }) => path === '/start')).toBe(false)
})

test('the end is a choice of three', async () => {
  const { sent } = openChat(madeUpGoal())
  const ends = await screen.findByRole('radiogroup', { name: 'Ends' })
  fireEvent.click(within(ends).getByRole('radio', { name: 'When I stop it' }))
  expect(screen.getByText('It still pauses when it gets nowhere.')).toBeTruthy()
  fireEvent.click(within(ends).getByRole('radio', { name: 'At a time' }))
  fireEvent.change(screen.getByLabelText('Until'), { target: { value: '07:30' } })
  await waitFor(() => expect(sent).toHaveLength(1))
  const { end } = sent[0]!.body.orders!
  expect(screen.getByText(/^(today|tomorrow)$/)).toBeTruthy()
  expect(end.kind === 'time' && new Date(end.at) > new Date()).toBe(true)
  expect(end.kind === 'time' && new Date(end.at).getMinutes()).toBe(30)
})

test('agents: named, added, let start, given a screen and taken off', async () => {
  const { sent } = openChat(madeUpGoal())
  const field = await write('Tidy it, @rev')
  fireEvent.click(within(screen.getByRole('group', { name: 'Agents to name' })).getByRole('button', { name: 'reviewer' })) // prettier-ignore
  expect(field.value).toBe('Tidy it, @reviewer ')
  // Named in the text, so it is on the list and goes only with its name.
  const group = screen.getByRole('group', { name: 'Agents' })
  fireEvent.click(within(group).getByRole('button', { name: 'reviewer' }))
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  await write('Tidy it')
  fireEvent.click(button('Add an agent'))
  fireEvent.click(button(/reviewer.*Codex/))
  const box = within(screen.getByRole('group', { name: 'reviewer' }))
  fireEvent.click(box.getByRole('radio', { name: 'Browser' }))
  fireEvent.click(box.getByRole('button', { name: 'Let it start' }))
  await waitFor(() => expect(sent.at(-1)?.body.orders).toMatchObject({ starts: 'reviewer', added: ['builder'], screens: { reviewer: 'browser' } })) // prettier-ignore
  fireEvent.click(within(group).getByRole('button', { name: 'builder' }))
  expect(screen.getByText('None. You can turn one on on its page.')).toBeTruthy()
  fireEvent.click(button('Remove'))
  expect(within(group).queryByRole('button', { name: 'builder' })).toBeNull()
})

test('a command for “Done when” is added from the card with the password, and is a line at once', async () => {
  const none = madeUpGoal({ offers: { ...offers, commands: [] } })
  const { sent } = openChat(none)
  await text()
  fireEvent.click(button(/^More/))
  fireEvent.click(button(/^Done when/))
  expect(screen.queryByRole('button', { name: 'Pick a command' })).toBeNull()
  fireEvent.click(button('Add a command'))
  const list = within(await screen.findByRole('dialog'))
  fireEvent.click(await list.findByRole('button', { name: 'Add a command' }))
  fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'make test' } })
  const password = () => screen.getByLabelText('Security password')
  fireEvent.change(password(), { target: { value: 'wrong' } })
  fireEvent.click(button('Add'))
  await screen.findByRole('alert')
  fireEvent.change(password(), { target: { value: 'made up' } })
  fireEvent.click(button('Add'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('combobox', { name: 'A command' })).toHaveProperty('value', 'make test')
  await waitFor(() => expect(sent.at(-1)?.body.orders?.doneWhen).toMatchObject([{ kind: 'command', words: 'make test' }])) // prettier-ignore
})

test('a goal whose agent has no project here offers no list', async () => {
  openChat(madeUpGoal({ offers: { ...offers, commands: [], commandsIn: null } }))
  await text()
  fireEvent.click(button(/^More/))
  fireEvent.click(button(/^Done when/))
  expect(screen.queryByRole('button', { name: /command/ })).toBeNull()
})

test('under More: lines that Score runs or somebody sees, and what is asked first', async () => {
  const { sent } = openChat(madeUpGoal())
  await text()
  const more = button(/^More/)
  expect(more.textContent).toContain('Done when, ask me first')
  fireEvent.click(more)
  // A plan's limit is only there for a program that reports one.
  expect(screen.queryByText('If a plan’s limit is used up')).toBeNull()
  fireEvent.click(button(/^Done when/))
  fireEvent.click(button('Pick a command'))
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'A command' }))
  fireEvent.click(button('Add something to see'))
  const line = screen.getByRole('textbox', { name: 'Something to be seen' })
  expect(document.activeElement).toBe(line)
  expect(screen.getByText('It says so itself')).toBeTruthy()
  fireEvent.change(line, { target: { value: 'It is\nshort' } })
  await waitFor(() =>
    expect(sent.at(-1)?.body.orders?.doneWhen).toMatchObject([
      { kind: 'command', words: 'npm test' },
      { kind: 'see', words: 'It is short' },
    ]),
  )
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove this line' })[0]!)
  expect(document.activeElement).toBe(button('Add something to see'))
  fireEvent.click(button(/^Ask me first/))
  fireEvent.click(screen.getByRole('checkbox', { name: 'New packages' }))
  await waitFor(() => expect(sent.at(-1)?.body.orders?.askFirst).toEqual({ look: true, packages: false })) // prettier-ignore
})

test('a draft fills the card in; the person still starts it', async () => {
  const { sent } = openChat(madeUpGoal(), ({ path }, goal) =>
    path === '/draft'
      ? { ...goal, version: goal.version + 1, orders: { ...goal.orders, text: 'Better words' } }
      : undefined,
  )
  const field = await text()
  fireEvent.click(button('Draft it for me'))
  expect(screen.getByRole('status').textContent).toContain('builder writes a draft')
  await waitFor(() => expect(field.value).toBe('Better words'))
  expect(sent.map(({ path }) => path)).toEqual(['/draft'])
})

test('a draft that comes while the person writes takes only what they left alone', async () => {
  let answer: () => void = () => undefined
  const { sent } = openChat(madeUpGoal(), ({ path }, goal) =>
    path === '/draft'
      ? new Promise((done) => {
          const doneWhen = [{ id: 'd', kind: 'see' as const, words: 'It is short' }]
          answer = () => done({ ...goal, version: 7, orders: { ...goal.orders, text: 'Better words', doneWhen } }) // prettier-ignore
        })
      : undefined,
  )
  await text()
  fireEvent.click(button('Draft it for me'))
  await waitFor(() => expect(sent).toHaveLength(1))
  const field = await write('Mine, and')
  const rounds = screen.getByRole<HTMLInputElement>('spinbutton', { name: /Rounds/ })
  fireEvent.change(rounds, { target: { value: '' } })
  answer()
  await waitFor(() => expect(button('Draft it for me')).toBeTruthy())
  expect([field.value, rounds.value]).toEqual(['Mine, and', ''])
  const { version, orders } = (
    await waitFor(() => {
      const last = sent.at(-1)!
      expect(last).toMatchObject({ path: '', body: { version: 7 } })
      return last
    })
  ).body
  expect(version).toBe(7)
  expect(orders).toMatchObject({ text: 'Mine, and', doneWhen: [{ words: 'It is short' }] })
  expect(field.value).toBe('Mine, and')
})

test('a card that was changed in another window is never written over', async () => {
  const theirs = madeUpGoal({ version: 5, orders: { ...madeUpGoal().orders, text: 'Theirs' } })
  const { set, sent } = openChat(madeUpGoal(), ({ path }) =>
    path === '' ? refusal('The goal was changed somewhere else.') : undefined,
  )
  const field = await write('Mine')
  set(theirs)
  expect((await screen.findByRole('alert')).textContent).toContain('changed somewhere else')
  expect(field.value).toBe('Mine')
  fireEvent.click(await screen.findByRole('button', { name: 'Show the newer card' }))
  expect(field.value).toBe('Theirs')
  expect(sent.every(({ body }) => body.version === 1)).toBe(true)
})

test('a card nobody writes on follows the other window', async () => {
  const { set } = openChat(madeUpGoal())
  const field = await text()
  set(madeUpGoal({ version: 2, orders: { ...madeUpGoal().orders, text: 'Theirs' } }))
  await waitFor(() => expect(field.value).toBe('Theirs'))
})

test('an ended goal says so where it was given; how it ended stands at the end of the chat', async () => {
  const ended = { outcome: 'met', note: 'It fits on a phone.', at: '2026-10-24T16:27:00.000Z' } as const // prettier-ignore
  openChat(atWork({ state: 'ended', ended, round: 5 }))
  const card = within(await screen.findByRole('region', { name: 'Goal' }))
  expect(card.getByText('Ended')).toBeTruthy()
  expect(screen.queryByText('It fits on a phone.')).toBeNull()
  expect(screen.queryByRole('region', { name: 'Goal at work' })).toBeNull()
})
