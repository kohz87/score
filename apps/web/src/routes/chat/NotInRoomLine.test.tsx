import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { protectedClasses } from '../../themes/protected-surfaces.ts'
import { NotInRoomLine } from './NotInRoomLine.tsx'

// S6-2: the quiet line under a message that names an agent who isn't in the room, and its one button.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Notice = Extract<MessagePart, { kind: 'notice' }>
const agents = [{ id: 'reviewer', name: 'reviewer' }] as AgentSummary[]
const line = (add?: Notice['add']): Notice => ({
  ...{ kind: 'notice', code: 'not_in_room', text: 'reviewer isn’t in this room.' },
  ...(add ? { add } : {}),
})
const show = (part: Notice, readOnly = false) =>
  render(
    <NotInRoomLine {...{ part, agents, readOnly }} message={{ id: 'm 1', roomId: 'room-1' }} />,
  )
const button = () => screen.queryByRole('button')

test('the button is there only while the agent can be added, by somebody who may', () => {
  show(line({ agentId: 'reviewer', state: 'open' }))
  expect(screen.getByRole('note').textContent).toBe('reviewer isn’t in this room. Add reviewer')
  // No theme hides or covers it.
  expect(screen.getByRole('note').getAttribute('data-protected')).toBe('block')
  expect(protectedClasses).toContain(screen.getByRole('note').classList[0])
  for (const [part, readOnly] of [
    [line({ agentId: 'reviewer', state: 'open' }), true],
    [line({ agentId: 'reviewer', state: 'added' }), false],
    [line(), false],
  ] as const) {
    cleanup()
    show(part, readOnly)
    expect(button()).toBeNull()
  }
})

test('one press asks once, however often it is pressed; a refusal is said and can be tried again', async () => {
  const sent: [string, unknown][] = []
  let answer: (response: Response) => void = () => {}
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    sent.push([String(url), JSON.parse(String(init.body))])
    return new Promise<Response>((resolve) => (answer = resolve))
  })
  show(line({ agentId: 'reviewer', state: 'open' }))
  fireEvent.click(button()!)
  fireEvent.click(button()!)
  expect(button()!.textContent).toBe('Adding…')
  expect(sent).toEqual([['/api/rooms/room-1/messages/m%201/add', { agentId: 'reviewer' }]])
  answer(Response.json({ error: { code: 'conflict', message: 'Not now.' } }, { status: 409 }))
  expect((await screen.findByRole('alert')).textContent).toContain('Not now.')
  fireEvent.click(button()!)
  await waitFor(() => expect(sent).toHaveLength(2))
  const message: Message = {
    ...{ id: 'm 1', roomId: 'room-1', author: { kind: 'you' }, to: [], refs: [], parts: [] },
    ...{ createdAt: '2026-12-26T00:00:00.000Z', streaming: false },
  }
  answer(Response.json(message))
  // It waits for the message to change, so it can't be pressed in between.
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(button()!.textContent).toBe('Adding…')
})
