import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import * as holdPlace from '../../routes/chat/hold-place.ts'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import { atWork, button, madeUpGoal, openChat, refusal } from './goal-test-helpers.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const strip = () => screen.findByRole('region', { name: 'Goal at work' })

test('the strip says the round, who works, what happens now and what is met', async () => {
  const { set } = openChat(atWork())
  const root = await strip()
  const words = root.textContent
  expect(words).toContain('Round 4 of 10')
  expect(words).toContain('4 working · 1 waits')
  expect(words).toContain('builder works with 3 sub-agents')
  expect(words).toContain('2 of 3 met')
  // What the person asked for stands on the card.
  expect(words).not.toContain('Tidy the list')
  const size = root.querySelectorAll('*').length
  set(atWork({ changed: true }))
  await waitFor(() => expect(root.textContent).toContain('Your change holds from round 5'))
  // It takes the place of what happens now, so the strip keeps its size.
  expect(root.textContent).not.toContain('sub-agents')
  expect(root.querySelectorAll('*')).toHaveLength(size)
})

test('who does what opens over the chat, and a press on a name opens that agent’s work', async () => {
  openChat(atWork())
  const root = await strip()
  const inPlace = [...root.children]
  const summary = within(root).getByRole('button', { name: /Round 4/ })
  fireEvent.click(summary)
  const over = screen.getByRole('region', { name: 'Who does what' })
  // One more box, which takes no room: all the rest of the strip is as it was.
  expect(over.className).toBe('goal-over')
  expect([...root.children].filter((child) => child !== over)).toEqual(inPlace)
  const css = readFileSync(join(__dirname, 'goal.css'), 'utf8')
  expect(css).toMatch(/\.goal-over \{\s*position: absolute;/)
  const [first] = within(over).getAllByRole('listitem')
  expect(
    within(first!)
      .getAllByRole('listitem')
      .map(({ textContent }) => textContent),
  ).toEqual([
    'The formsworks',
    'The emailsworks',
    'The tablesworks',
    'reviewerGoes through the appwaits for builder',
  ])
  expect(within(over).getByRole('link').getAttribute('href')).toBe('/b?with=builder&chat=chat-new')
  fireEvent.click(within(root).getByRole('button', { name: /2 of 3 met/ }))
  expect(screen.queryByRole('region', { name: 'Who does what' })).toBeNull()
  const lines = screen.getByRole('region', { name: 'Done when' })
  expect(lines.textContent).toContain('418 tests passed')
  fireEvent.keyDown(lines, { key: 'Escape' })
  expect(screen.queryByRole('region', { name: 'Done when' })).toBeNull()
  expect(document.activeElement).toBe(within(root).getByRole('button', { name: /2 of 3 met/ }))
  fireEvent.click(summary)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('region', { name: 'Who does what' })).toBeNull()
})

test('Change opens the card at the end of the chat; it holds once it is saved', async () => {
  const { sent } = openChat(atWork())
  const root = await strip()
  const before = root.children.length
  const change = within(root).getByRole('button', { name: 'Change' })
  change.focus()
  const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
  const pressed = vi.spyOn(holdPlace, 'askPlace')
  fireEvent.click(change)
  const card = within(screen.getByRole('region', { name: 'Change the goal' }))
  expect(document.activeElement?.textContent).toBe('Change the goal')
  // The title is what is scrolled to last: a card taller than the chat begins there, and the chat keeps that place.
  expect(scrolled.mock.instances.at(-1)).toBe(document.activeElement)
  expect(pressed).toHaveBeenCalled()
  expect(card.getByText('Holds from round 5')).toBeTruthy()
  expect(root.children).toHaveLength(before)
  const rounds = card.getByRole('spinbutton')
  fireEvent.change(rounds, { target: { value: '3' } })
  fireEvent.click(card.getByRole('button', { name: 'Save' }))
  expect(card.getByRole('alert').textContent).toBe('Round 4 has begun, so at least 4.')
  fireEvent.change(rounds, { target: { value: '12' } })
  // Longer than the pause after which a card that is filled in would be kept.
  await new Promise((done) => setTimeout(done, 700))
  expect(sent).toEqual([])
  fireEvent.click(card.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Change the goal' })).toBeNull())
  expect(sent).toMatchObject([{ path: '', body: { orders: { end: { kind: 'rounds', rounds: 12 } } } }]) // prettier-ignore
  expect(document.activeElement).toBe(change)
})

test('in the last round the card says so and has one more ready, also when that round begins under it', async () => {
  const at = (round: number) => atWork({ round, orders: { ...madeUpGoal().orders, end: { kind: 'rounds', rounds: 4 } } }) // prettier-ignore
  const { set, sent } = openChat(at(3))
  fireEvent.click(within(await strip()).getByRole('button', { name: 'Change' }))
  const card = within(screen.getByRole('region', { name: 'Change the goal' }))
  const rounds = card.getByRole<HTMLInputElement>('spinbutton')
  expect([card.getByText('Holds from round 4'), rounds.value]).toEqual([expect.anything(), '4'])
  set(at(4))
  expect(await card.findByText('This is the last round')).toBeTruthy()
  expect(rounds.value).toBe('5')
  fireEvent.change(card.getByRole('textbox', { name: 'Goal' }), { target: { value: 'More' } })
  fireEvent.click(card.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]!.body.orders).toMatchObject({ text: 'More', end: { rounds: 5 } })
})

test('after the time that was chosen the card has its next one ready', async () => {
  const end = { kind: 'time', at: '2026-10-24T10:00:00.000Z' } as const
  openChat(atWork({ orders: { ...madeUpGoal().orders, end } }))
  fireEvent.click(within(await strip()).getByRole('button', { name: 'Change' }))
  const card = within(screen.getByRole('region', { name: 'Change the goal' }))
  expect(card.getByText('This is the last round')).toBeTruthy()
  expect(card.getByText(/^(today|tomorrow)$/)).toBeTruthy()
})

test('on a phone a running goal changes only its end and what happens at a limit', async () => {
  vi.stubGlobal('matchMedia', () => ({
    ...{ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined },
  }))
  const { offers } = madeUpGoal()
  openChat(atWork({ offers: { ...offers, limit: true } }))
  fireEvent.click(within(await strip()).getByRole('button', { name: 'Change' }))
  const card = within(screen.getByRole('region', { name: 'Change the goal' }))
  expect(card.queryByRole('textbox')).toBeNull()
  expect(card.queryByText('Agents')).toBeNull()
  expect(card.queryByRole('button', { name: 'End the goal' })).toBeNull()
  fireEvent.click(card.getByRole('button', { name: /^More/ }))
  expect(card.queryByText('Done when')).toBeNull()
  fireEvent.click(card.getByRole('button', { name: /^If a plan’s limit/ }))
  expect(card.getByRole('checkbox', { name: 'Go on once it resets' })).toBeTruthy()
})

test('Stop pauses; it can go on, be changed and be ended', async () => {
  const { sent } = openChat(atWork())
  fireEvent.click(within(await strip()).getByRole('button', { name: 'Stop' }))
  const paused = within(await screen.findByRole('region', { name: 'You stopped it' }))
  await waitFor(() => expect(document.activeElement?.textContent).toBe('You stopped it'))
  expect(paused.getAllByText('paused')).toHaveLength(5)
  expect(screen.queryByRole('region', { name: 'Goal at work' })).toBeNull()
  fireEvent.click(paused.getByRole('button', { name: 'Go on' }))
  fireEvent.click(within(await strip()).getByRole('button', { name: 'Change' }))
  fireEvent.click(button('End the goal'))
  expect(await screen.findByRole('region', { name: 'Goal not met' })).toBeTruthy()
  expect(sent.map(({ path }) => path)).toEqual(['/stop', '/go-on', '/end'])
  // The button is gone; the keyboard goes on where the person writes.
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }))
})

test('a Stop that didn’t work says so in the strip', async () => {
  openChat(atWork(), () => refusal('This goal has ended.'))
  fireEvent.click(within(await strip()).getByRole('button', { name: 'Stop' }))
  expect((await screen.findByRole('alert')).textContent).toBe('This goal has ended.')
})

test('a goal that gets nowhere says why and where to write; without a runner it can’t go on', async () => {
  const note = 'The same check failed three times.'
  const paused = { reason: 'brake', note, at: '2026-10-24T09:00:00.000Z' } as const
  const { set } = openChat(atWork({ state: 'paused', paused }))
  const card = within(await screen.findByRole('region', { name: 'It gets nowhere, so it paused' }))
  expect(card.getByText(note)).toBeTruthy()
  expect(card.getByText('You can write below what it should try.')).toBeTruthy()
  const { offers } = madeUpGoal()
  set(atWork({ state: 'paused', paused, offers: { ...offers, noStart: 'Not here.' } }))
  expect(await card.findByText('Not here.')).toBeTruthy()
  expect(card.queryByRole('button', { name: 'Go on' })).toBeNull()
})
