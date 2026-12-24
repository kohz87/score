import { ACTION_NAMES, type ActionKind } from '@score/contract'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { emit, mainIs, openApp, server } from '../home/home-test-helpers.tsx'

// RT.U5-1, step B: Settings › Rules, what the main agent may do.

const card = () => screen.findByRole('region', { name: 'What lead may do' })
const choice = (kind: ActionKind, name: string) =>
  within(screen.getByRole('group', { name: ACTION_NAMES[kind] })).getByRole('button', { name })
const chosen = (kind: ActionKind) =>
  within(screen.getByRole('group', { name: ACTION_NAMES[kind] }))
    .getAllByRole('button')
    .filter((one) => one.getAttribute('aria-pressed') === 'true')
    .map((one) => one.textContent)
const asks = () => screen.queryByLabelText('Security password') as HTMLInputElement | null
const puts = () => server.posts.map(({ body }) => body)

test('Home leads to it; every kind stands there with its rule, and money stays with the person', async () => {
  openApp('/b/home')
  fireEvent.click(await screen.findByRole('link', { name: 'What it may do' }))
  const one = await card()
  expect(one.getAttribute('data-protected')).toBe('flex')
  expect(chosen('read')).toEqual(['Do it'])
  expect(chosen('give')).toEqual(['Do it'])
  expect(chosen('send')).toEqual(['Ask me'])
  expect(chosen('buy')).toEqual(['Never'])
  expect(one.textContent).toMatch(/Move money, change passwords\s*Only you/)
  expect(screen.getByRole('heading', { name: 'When the other agents ask you first' })).toBeDefined()
})

test('a stricter rule counts at once; what reaches others takes the password first', async () => {
  openApp('/b/settings/rules')
  const one = await card()
  fireEvent.click(choice('give', 'Ask me'))
  await waitFor(() => expect(chosen('give')).toEqual(['Ask me']))
  expect(asks()).toBeNull()

  fireEvent.click(choice('send', 'Do it'))
  // Nothing is said as done before it is.
  expect(chosen('send')).toEqual(['Ask me'])
  expect(puts()).toHaveLength(1)
  fireEvent.change(asks()!, { target: { value: 'wrong' } })
  // As a real press does; it is off while the answer is on its way.
  screen.getByRole('button', { name: 'Let it do this' }).focus()
  fireEvent.click(screen.getByRole('button', { name: 'Let it do this' }))
  expect((await within(one).findByRole('alert')).textContent).not.toBe('')
  expect(chosen('send')).toEqual(['Ask me'])
  expect(asks()!.value).toBe('')
  // Whoever uses the keyboard goes on typing.
  await waitFor(() => expect(document.activeElement).toBe(asks()))

  fireEvent.change(asks()!, { target: { value: 'right' } })
  fireEvent.click(screen.getByRole('button', { name: 'Let it do this' }))
  await waitFor(() => expect(chosen('send')).toEqual(['Do it']))
  expect(asks()).toBeNull()
  expect(within(one).queryByRole('alert')).toBeNull()
  expect(puts().at(-1)).toEqual({ agentId: 'lead', kind: 'send', rule: 'do', password: 'right' })
})

test('a password typed for one kind is never sent for another, and Cancel changes nothing', async () => {
  openApp('/b/settings/rules')
  await card()
  fireEvent.click(choice('send', 'Do it'))
  fireEvent.change(asks()!, { target: { value: 'right' } })
  fireEvent.click(choice('delete', 'Do it'))
  expect(asks()!.value).toBe('')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Let it do this' }).disabled).toBe(true) // prettier-ignore
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(asks()).toBeNull()
  expect(puts()).toEqual([])
})

test('another window’s rule shows here, and with another main agent its own rules; with none there is no card', async () => {
  openApp('/b/settings/rules')
  await card()
  server.rules = { ...server.rules, publish: 'never' }
  act(() => emit('home.changed', { main: server.home.main!.agentId }))
  await waitFor(() => expect(chosen('publish')).toEqual(['Never']))
  server.home = mainIs('reviewer')
  act(() => emit('home.changed', { main: server.home.main!.agentId }))
  expect(await screen.findByRole('region', { name: 'What reviewer may do' })).toBeDefined()
  server.home = mainIs(null)
  act(() => emit('home.changed', { main: null }))
  await waitFor(() => expect(screen.queryByRole('region', { name: /may do$/ })).toBeNull())
  expect(await screen.findByRole('heading', { name: 'Rules' })).toBeDefined()
})

test('rules that couldn’t be loaded can be asked for again', async () => {
  server.rulesFail = true
  openApp('/b/settings/rules')
  const problem = await screen.findByText(/the rules of your main agent/, {}, { timeout: 10_000 })
  expect(screen.queryByRole('region', { name: 'What lead may do' })).toBeNull()
  server.rulesFail = false
  fireEvent.click(within(problem).getByRole('button', { name: 'Try again' }))
  await card()
  expect(screen.queryByText(/the rules of your main agent/)).toBeNull()
}, 20_000)
