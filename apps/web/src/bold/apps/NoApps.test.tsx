import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { doing, everythingInView, openApps, refusal } from './apps-test-helpers.tsx'

beforeEach(everythingInView)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const chat = {
  ...{ id: 'chat-new', roomId: 'direct-designer', title: 'New chat', state: 'open' },
  ...{ holderAgentId: null, isDefault: false, exchangeBudget: null, jobTurnLimit: null },
  ...{ spendCapUsd: null, recipe: null, unread: 0, activeAgents: [], lastMessageAt: null },
  ...{ messageCount: 0, summary: null, source: null, reportBack: null },
  ...{ createdAt: '2026-12-23T08:00:00.000Z', updatedAt: '2026-12-23T08:00:00.000Z' },
}
const newChat = () => screen.findByRole('button', { name: 'New chat' })

test('U1-33: “New chat” beside the sentence opens a new chat with the first agent; a refusal is said', async () => {
  const answers: unknown[] = [refusal(500, 'No.'), chat]
  const stage = await openApps([], {
    others: { '/api/agents/designer/chats': () => answers.shift() },
  })
  const button = await newChat()
  expect(button.parentElement!.textContent).toContain('Ask an agent for a page')
  expect(button.title).toBe('New chat with designer')
  await doing(() => fireEvent.click(button))
  expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t start a chat. Try again.')
  await doing(() => fireEvent.click(button))
  expect(stage.at()).toBe('/b?with=designer&chat=chat-new')
  const made = stage.asked.filter((one) => one.path === '/api/agents/designer/chats')
  expect(made.map((one) => one.method)).toEqual(['POST', 'POST'])
})

test('U1-33: without an agent the button is the way to add one', async () => {
  await openApps([], { others: { '/api/agents': () => ({ asOfSeq: 0, items: [] }) } })
  const link = await screen.findByRole('link', { name: 'Add your first agent' })
  expect(link.getAttribute('href')).toBe('/b/agents?add=agent')
  expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull()
})
