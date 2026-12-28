import type { AgentSummary } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { jsonResponse } from '../room/room-test-utils.tsx'
import { builder, renderDirect, resetDirectChatTest, stub } from './DirectChat-test-helpers.tsx'

afterEach(resetDirectChatTest)

const open = async (agent: AgentSummary) => {
  const asked: string[] = []
  const posts = stub([], (url) => {
    if (url.startsWith('/api/goals')) {
      asked.push(url)
      return jsonResponse({ asOfSeq: 1, goal: null })
    }
    return url === '/api/commands' ? jsonResponse({ commands: [] }) : undefined
  })
  renderDirect('?with=builder', { agent })
  const field = await screen.findByPlaceholderText<HTMLTextAreaElement>('Message builder privately')
  return { asked, posts, field }
}
const coder: AgentSummary = { ...builder, runtime: 'claude-code' }
const words = (posts: { body: unknown }[]) => posts.map(({ body }) => (body as { text?: string }).text) // prettier-ignore

test('a coding agent’s chat offers /goal, and sends it to the server as it is', async () => {
  const { field, posts } = await open(coder)
  fireEvent.change(field, { target: { value: '/go' } })
  expect((await screen.findByRole('option', { name: /\/goal/ })).textContent).toContain('long work')
  fireEvent.change(field, { target: { value: '/goal Tidy the list' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(words(posts)).toEqual(['/goal Tidy the list']))
})

test('“Start long work” asks for the card and leaves what is being written', async () => {
  const { field, posts } = await open(coder)
  fireEvent.change(field, { target: { value: 'Half a sen' } })
  fireEvent.click(screen.getByRole('button', { name: 'Attach, voice and commands' }))
  fireEvent.click(screen.getByRole('button', { name: 'Start long work' }))
  await waitFor(() => expect(words(posts)).toEqual(['/goal']))
  expect(field.value).toBe('Half a sen')
})

test('any other agent’s chat offers neither and asks for no goal; the server says why /goal isn’t for it', async () => {
  const { asked, field, posts } = await open(builder)
  fireEvent.click(screen.getByRole('button', { name: 'Attach, voice and commands' }))
  expect(screen.queryByRole('button', { name: 'Start long work' })).toBeNull()
  fireEvent.change(field, { target: { value: '/goal Tidy' } })
  expect(screen.queryByRole('option', { name: /\/goal/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(words(posts)).toEqual(['/goal Tidy']))
  expect(asked).toEqual([])
})
