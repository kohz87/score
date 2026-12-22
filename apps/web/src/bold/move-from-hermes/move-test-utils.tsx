import type { HermesCopyPreview } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { button, provider, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { MoveDialog } from './MoveDialog.tsx'

// Tests of the move dialogs, over made-up answers of the routes of contract section 26.

type Answers = Parameters<typeof serve>[0]

/** jsdom has no modal dialogs. */
export function fakeDialogs() {
  const proto = HTMLDialogElement.prototype as { showModal?: () => void }
  const original = proto.showModal
  beforeEach(() => {
    proto.showModal = function (this: HTMLDialogElement) {
      this.open = true
    }
  })
  afterEach(() => {
    if (original) proto.showModal = original
    else delete proto.showModal
    disposeRoomTest()
    vi.unstubAllGlobals()
  })
}

export const moved = (over: object = {}) =>
  Response.json({ engine: 'score', reset: ['network', 'grants'], taken: [], ...over })

export const world = (answers: Answers) =>
  serve({
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/models': () =>
      Response.json({ items: [{ model: 'small', label: 'Small', contextTokens: null }] }),
    'GET rooms': () =>
      Response.json({
        ...{ asOfSeq: 0, directs: [], projects: [] },
        rooms: [
          {
            ...{ id: 'room-1', name: 'Team room', kind: 'room', leadAgentId: 'lead' },
            ...{ members: ['lead'], unread: 0, activeAgents: [], channels: [] },
          },
        ],
      }),
    ...answers,
  })

export function openMove(answers: Answers, agentId = 'lead') {
  const server = world(answers)
  const onClose = vi.fn()
  const ui = <MoveDialog agentId={agentId} name={agentId} onClose={onClose} />
  return { ...server, onClose, ui, view: renderInRoom(ui) }
}
export const answer = (preview: HermesCopyPreview) => () => Response.json(preview)

export async function next(title: string) {
  await waitFor(() => expect(button('Next').disabled).toBe(false))
  fireEvent.click(button('Next'))
  expect(screen.getByRole('heading', { level: 3, name: title })).toBeDefined()
}
export async function toLast() {
  await next('What comes along')
  await next('First, in Hermes')
  await next('Move')
}
