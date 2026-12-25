import type { Message } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { agents, makeMessage } from '../../bold/room/room-test-utils.tsx'
import { MessageItem } from './MessageItem.tsx'

afterEach(cleanup)

const view = (author: Message['author'], via?: 'telegram' | 'mcp') =>
  render(
    <MemoryRouter>
      <MessageItem
        message={makeMessage({
          ...{ id: 'one', author },
          parts: [{ kind: 'text', text: 'Hello', ...(via ? { via } : {}) }],
        })}
        agents={agents}
        bold
      />
    </MemoryRouter>,
  )

/** RT.U5-2: a small word beside the time, and nothing more. */
test('a message from Telegram says so beside its time; no other does, and an agent can’t claim it', () => {
  view({ kind: 'you' }, 'telegram')
  expect(document.querySelector('time')!.nextElementSibling!.textContent).toBe('Telegram')
  for (const [author, via] of [
    [{ kind: 'you' }, undefined],
    [{ kind: 'you' }, 'mcp'],
    [{ kind: 'agent', agentId: 'builder' }, 'telegram'],
  ] as const) {
    cleanup()
    view(author, via)
    expect(screen.queryByText('Telegram')).toBeNull()
  }
})

/** A reply in Telegram to a message that Score has forgotten lands in the usual chat, and says so there. */
test('an answer to a message Score no longer knows says why it stands here', () => {
  const parts: Message['parts'] = [{ kind: 'text', text: 'Yes', via: 'telegram', lostReply: true }]
  render(
    <MemoryRouter>
      <MessageItem
        message={makeMessage({ id: 'one', author: { kind: 'you' }, parts })}
        agents={agents}
        bold
      />
    </MemoryRouter>,
  )
  expect(document.querySelector('.chat-from-telegram')!.textContent).toBe(
    'Telegram · answers a message Score no longer knows, so it came here',
  )
})

/** Decision 231: what an agent wrote to the person's phone stands in the chat with how it went. */
test('a message an agent sent to Telegram says how that went; one of the person never does', () => {
  const show = (author: Message['author'], toTelegram: 'waits' | 'sent' | 'ended' | 'unknown') => {
    cleanup()
    const parts: Message['parts'] = [{ kind: 'text', text: 'Hello', toTelegram }]
    render(
      <MemoryRouter>
        <MessageItem message={makeMessage({ id: 'one', author, parts })} agents={agents} bold />
      </MemoryRouter>,
    )
    return document.querySelector('.chat-to-telegram')?.textContent
  }
  const builder = { kind: 'agent', agentId: 'builder' } as const
  expect(show(builder, 'waits')).toBe('Waits for Telegram')
  expect(show(builder, 'sent')).toBe('Sent to Telegram')
  expect(show(builder, 'ended')).toBe('Not sent to Telegram')
  expect(show(builder, 'unknown')).toBe('May not have reached Telegram')
  expect(show({ kind: 'you' }, 'sent')).toBeUndefined()
})
