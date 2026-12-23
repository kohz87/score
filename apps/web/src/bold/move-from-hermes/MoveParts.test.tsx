import type { CopyItem, HermesCopyPreview } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { button } from '../providers/providers-test-utils.tsx'
import { renderInRoom } from '../room/room-test-utils.tsx'
import { BlockerList } from './MoveFirst.tsx'
import { MoveOffer } from './MoveOffer.tsx'
import { MoveParts } from './MoveParts.tsx'
import { digestOf, leadFree } from './move-fixtures.ts'
import { NO_CHANGES, NO_CHOICES } from './move-model.ts'
import { fakeDialogs, world } from './move-test-utils.tsx'

// "Show all" of a long text, where a blocker leads, and which agents are offered the move (RT.R7-7).

fakeDialogs()
const COPY = 'GET agents/lead/hermes-copy'
const long: CopyItem = {
  ...{ id: 'n9', label: 'The long one', result: 'copied', why: null },
  ...{ text: null, bytes: 2_000_000 },
}
const withNote = (note: CopyItem, digest = digestOf('b')): HermesCopyPreview => {
  const preview = leadFree({ digest })
  return {
    ...preview,
    parts: preview.parts.map((one) => (one.part === 'notes' ? { ...one, items: [note] } : one)),
  }
}
const show = () =>
  renderInRoom(
    <MoveParts
      preview={withNote(long)}
      choices={NO_CHOICES}
      changes={NO_CHANGES}
      onTick={() => {}}
      onKeep={() => {}}
    />,
  )

test('a text that didn’t fit is read when the person asks for it, and not before', async () => {
  const { sent } = world({ [COPY]: () => Response.json(withNote({ ...long, text: 'All of it.' })) })
  show()
  expect(sent.filter(({ path }) => path.includes('hermes-copy'))).toEqual([])
  fireEvent.click(button('Show all of The long one'))
  expect((await screen.findByLabelText('Text of The long one')).textContent).toBe('All of it.')
})

test('words of another reading are never shown as those of this one', async () => {
  world({ [COPY]: () => Response.json(withNote({ ...long, text: 'Other.' }, digestOf('d'))) })
  show()
  fireEvent.click(button('Show all of The long one'))
  expect((await screen.findByRole('alert')).textContent).toContain('Something changed in Hermes')
  expect(screen.queryByText('Other.')).toBeNull()
})

test('a blocker leads where the server says, and nowhere without a page', () => {
  world({})
  renderInRoom(
    <BlockerList
      agentId="lead"
      blockers={[
        { kind: 'run', id: 'orc-1', label: 'Release', target: 'run' },
        { kind: 'run', id: 'takeover', label: 'Its desktop', target: null },
        { kind: 'hermes_job', id: 'a1', label: 'Morning overview' },
      ]}
    />,
  )
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['Release'])
})

test('the offer asks one light question, and never for the whole preview', async () => {
  const { sent } = world({
    'GET settings/hermes-left': () =>
      Response.json({
        onHermes: [{ agentId: 'lead', name: 'lead' }],
        ...{ left: [], lastMove: null, onTwice: [], unreadable: [] },
      }),
  })
  renderInRoom(
    <>
      <MoveOffer agentId="lead" onMove={() => {}} />
      <MoveOffer agentId="writer" onMove={() => {}} />
    </>,
  )
  await screen.findByRole('button', { name: 'Move to Score' })
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(screen.getAllByRole('button')).toHaveLength(1)
})
