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
