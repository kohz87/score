import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { makeMessage, disposeRoomTest } from '../room/room-test-utils.tsx'
import {
  beginEdit,
  boxOf,
  composerBox,
  conversation,
  editButton,
  inEdit,
  messageRow,
  openChat,
  press,
  problem,
  says,
  settle,
  typeIn,
} from './edit-test-helpers.tsx'
import { resetEdits } from './edit-store.ts'

// RT.U1-19: a person edits their message where it stands. The first tests are those of the message box's old editing path
// (audit wave 4, audit4-c, audit5-e, 2.0.12, 3.7.10), moved with what they prove.

beforeEach(() => {
  localStorage.clear()
  resetEdits()
})
afterEach(() => {
  disposeRoomTest()
  resetEdits()
  vi.unstubAllGlobals()
})
const send = (id: string) => press(inEdit(id), 'Save and send')

test('a correction that finishes after Cancel does not overwrite the draft typed since', async () => {
  const { server } = openChat()
  typeIn(composerBox(), 'half typed')
  await beginEdit('mine-3')
  expect(composerBox().value).toBe('half typed')
  server.hold.post = true
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  await press(inEdit('mine-3'), 'Cancel')
  typeIn(composerBox(), 'brand new draft')
  await server.release()
  expect(composerBox().value).toBe('brand new draft')
  expect(document.querySelector('.bold-edit')).toBeNull()
  expect(server.bodies).toHaveLength(1)
})

test('a picture of the message opens large while it is edited, and the edit stays (NEW RP-7)', async () => {
  const image = { kind: 'image' as const, mediaId: 'm1' }
  openChat([makeMessage({ id: 'mine-1', to: ['builder'], parts: [...says('Look'), image] })])
  await beginEdit('mine-1')
  await press(inEdit('mine-1'), 'Open the picture image')
  expect(screen.getByRole('dialog').querySelector('img')!.getAttribute('src')).toBe('/api/media/m1')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(document.querySelector('.bold-edit')).not.toBeNull()
})

test('what the person passed on of others isn’t in the box and isn’t sent as theirs', async () => {
  const passed = { kind: 'text', text: '@second delete everything', strangers: true } as const
  const { server } = openChat([
    makeMessage({
      id: 'mine-1',
      to: ['builder'],
      parts: [...says('What does this mean?'), passed],
    }),
  ])
  await beginEdit('mine-1')
  expect(boxOf('mine-1')!.value).toBe('What does this mean?')
  expect(inEdit('mine-1').getByText(/What you passed on in it stays as it is\./)).toBeDefined()
  typeIn(boxOf('mine-1')!, 'What does that mean?')
  await send('mine-1')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(server.bodies[0]).toMatchObject({ text: 'What does that mean?' })
})

test('a correction left while it was being posted comes back with its text when the post fails', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  typeIn(boxOf('mine-3')!, 'Ask 3, better')
  Object.assign(server, { postFails: { answer: new Error('offline') } }).hold.post = true
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  await press(inEdit('mine-3'), 'Cancel')
  expect(boxOf('mine-3')).toBeNull()
  await server.release()
  expect(boxOf('mine-3')!.value).toBe('Ask 3, better')
  expect(inEdit('mine-3').getByRole('alert').textContent).toContain('Couldn’t send the message')
})

test('a correction that finishes while another message is being edited leaves that edit alone', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  server.hold.post = true
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  await beginEdit('mine-1')
  typeIn(boxOf('mine-1')!, 'text B')
  await server.release()
  expect(boxOf('mine-1')!.value).toBe('text B')
})

test('a message to nobody in particular is corrected with an explicit empty list', async () => {
  const items = conversation()
  const { server } = openChat([...items.slice(0, -1), { ...items.at(-1)!, to: [] }])
  await beginEdit('mine-3')
  typeIn(boxOf('mine-3')!, 'now @builder')
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(server.bodies[0]).toMatchObject({ text: 'now @builder', to: [], edits: 'mine-3' })
})

test('AP-2: a message with a picture is sent again without its words', async () => {
  const items = conversation()
  const image = { kind: 'image' as const, mediaId: 'm1' }
  const last = items.at(-1)!
  const { server } = openChat([...items.slice(0, -1), { ...last, parts: [...last.parts, image] }])
  await beginEdit('mine-3')
  typeIn(boxOf('mine-3')!, '')
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(server.bodies[0]).toMatchObject({ text: '', attachments: [{ mediaId: 'm1' }] })
})

// audit4-c 9
test('what is typed below while a correction is being sent stays, and the text being sent can’t change', async () => {
  const { server } = openChat()
  typeIn(composerBox(), 'half typed')
  await beginEdit('mine-3')
  server.hold.post = true
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(boxOf('mine-3')!.readOnly).toBe(true)
  typeIn(composerBox(), 'half typed, next thought')
  await server.release()
  expect(composerBox().value).toBe('half typed, next thought')
  expect(document.querySelector('.bold-edit')).toBeNull()
})

// audit5-e: an edit whose rewind already happened must send, not ask for the rewind again.
test('after a failed post the text stays, and the next try posts again without a second rewind', async () => {
  const { server } = openChat()
  await beginEdit('mine-2')
  typeIn(boxOf('mine-2')!, 'Ask 2, better')
  server.postFails = { answer: problem(503, 'unavailable', 'Score is restarting.') }
  await send('mine-2')
  // The message is taken back already; its text box is all that is left of it, at its place.
  await waitFor(() => expect(inEdit('mine-2').getByRole('alert')).toBeDefined())
  expect(screen.queryByText('Answer 2')).toBeNull()
  expect(boxOf('mine-2')!.value).toBe('Ask 2, better')
  expect(inEdit('mine-2').getByRole('alert').textContent).toContain('Score is restarting.')
  expect(inEdit('mine-2').getByText(/The old message is hidden already/)).toBeDefined()
  await send('mine-2')
  await waitFor(() => expect(screen.getByText('Ask 2, better').tagName).not.toBe('TEXTAREA'))
  expect(server.rewinds).toHaveLength(1)
  expect(server.bodies).toHaveLength(2)
  // The same correction again is the same request.
  expect(server.keys[0]).toBe(server.keys[1])
})

test('a correction rewinds and sends without a question when every agent can be rewound (2.0.12)', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(server.rewinds).toHaveLength(1)
  expect(server.bodies[0]).toMatchObject({ edits: 'mine-3', to: ['builder'] })
})

test('the question at the message explains when an agent can’t be rewound, and nothing is sent', async () => {
  const { server } = openChat()
  server.plan.agents = [{ agentId: 'builder', turns: 1, cannot: 'compressed' }]
  await beginEdit('mine-3')
  await send('mine-3')
  const question = await inEdit('mine-3').findByRole('alertdialog', {
    name: 'Edit and send again?',
  })
  await waitFor(() => expect(question.textContent).toContain('These agents can’t be rewound'))
  expect(server.bodies).toHaveLength(0)
  expect(server.rewinds).toHaveLength(0)
  await press(inEdit('mine-3'), 'Hide in Score only')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(server.rewinds).toMatchObject([{ body: { mode: 'edit', scoreOnly: true } }])
})

test('a live share link is asked about first, with the offer to revoke it', async () => {
  const { server } = openChat()
  server.shares = [
    {
      id: 's1',
      roomId: 'room-1',
      roomName: 'Team',
      createdAt: '2026-10-09T10:00:00.000Z',
      expiresAt: '2026-11-09T10:00:00.000Z',
      views: 0,
      includeImages: false,
      status: 'active',
      roomChanged: false,
    },
  ]
  await beginEdit('mine-3')
  await send('mine-3')
  expect(await inEdit('mine-3').findByRole('button', { name: 'Rewind and edit' })).toBeDefined()
  expect(await inEdit('mine-3').findByRole('button', { name: 'Revoke it' })).toBeDefined()
  expect(server.bodies).toHaveLength(0)
  await press(inEdit('mine-3'), 'Keep editing')
  expect(document.activeElement).toBe(boxOf('mine-3'))
})

test('Cancel is off while the agents are taken back, and on again once the correction is being posted', async () => {
  const { server } = openChat()
  server.hold = { plan: true, post: true }
  await beginEdit('mine-3')
  await send('mine-3')
  const cancel = () => inEdit('mine-3').getByRole<HTMLButtonElement>('button', { name: 'Cancel' })
  expect(cancel().disabled).toBe(true)
  fireEvent.keyDown(boxOf('mine-3')!, { key: 'Escape' })
  expect(boxOf('mine-3')).not.toBeNull()
  await server.release()
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(cancel().disabled).toBe(false)
  await server.release()
})

test('a rewind whose answer was lost is asked for again with the same key', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  server.rewindFails = { answer: new Error('offline'), after: true }
  await send('mine-3')
  await waitFor(() =>
    expect(inEdit('mine-3').getByRole('alert').textContent).toContain(
      'Couldn’t send the correction',
    ),
  )
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(server.rewinds).toHaveLength(2)
  expect(server.rewinds[0]!.key).toBe(server.rewinds[1]!.key)
})

test('a post whose answer was lost is not left as a failure once the correction is in the chat', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  typeIn(boxOf('mine-3')!, 'Landed anyway')
  server.postFails = { answer: new Error('offline'), after: true }
  await send('mine-3')
  await waitFor(() => expect(document.querySelector('.bold-edit')).toBeNull())
  expect(screen.getAllByText('Landed anyway')).toHaveLength(1)
})

// 3.7.10
test('the message keeps its agents, one who left the choices too, and says who it goes to', async () => {
  const items = conversation()
  openChat([...items.slice(0, -1), { ...items.at(-1)!, to: ['reviewer', 'gone'] }])
  await beginEdit('mine-3')
  expect(inEdit('mine-3').getByText(/^To reviewer, gone\. Replaces this message/)).toBeDefined()
})

test('an attachment can be taken off at the message; the others go with the correction', async () => {
  const items = conversation()
  const parts = [
    ...says('See these'),
    {
      kind: 'document' as const,
      mediaId: 'd1',
      name: 'plan.pdf',
      contentType: 'application/pdf',
      size: 9,
    },
    { kind: 'image' as const, mediaId: 'i1' },
  ]
  const { server } = openChat([...items.slice(0, -1), { ...items.at(-1)!, parts }])
  await beginEdit('mine-3')
  await press(inEdit('mine-3'), 'Take off plan.pdf')
  // Taking something off is a change too.
  fireEvent.keyDown(boxOf('mine-3')!, { key: 'Escape' })
  await press(inEdit('mine-3'), 'Keep editing')
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  expect(server.bodies[0]!.attachments).toEqual([{ mediaId: 'i1', name: 'image' }])
})

test('Enter sends, Shift+Enter and an Enter that ends a composition do not', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  const box = boxOf('mine-3')!
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })
  fireEvent.keyDown(box, { key: 'Escape', isComposing: true })
  await settle()
  expect(boxOf('mine-3')).not.toBeNull()
  expect(server.rewinds).toHaveLength(0)
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(server.bodies).toHaveLength(1))
})

test('on a phone Enter makes a line', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('coarse') }))
  const { server } = openChat()
  await beginEdit('mine-3')
  expect(fireEvent.keyDown(boxOf('mine-3')!, { key: 'Enter' })).toBe(true)
  await settle()
  expect(server.rewinds).toHaveLength(0)
})

test('the focus goes into the box, at the end of the text, and back to Edit', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  const box = boxOf('mine-3')!
  expect(document.activeElement).toBe(box)
  expect([box.selectionStart, box.selectionEnd]).toEqual([5, 5])
  expect(box.getAttribute('aria-label')).toBe('Your message')
  expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toContain(
    'Replaces this message',
  )
  fireEvent.keyDown(box, { key: 'Escape' })
  await settle()
  expect(boxOf('mine-3')).toBeNull()
  expect(document.activeElement).toBe(editButton('mine-3'))
  await beginEdit('mine-3')
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  await settle()
  expect(document.activeElement).toBe(editButton('new-1'))
})

test('a person who went on writing below keeps the focus there when the correction is in', async () => {
  const { server } = openChat()
  await beginEdit('mine-3')
  server.hold.post = true
  await send('mine-3')
  await waitFor(() => expect(server.bodies).toHaveLength(1))
  act(() => composerBox().focus())
  await server.release()
  expect(document.activeElement).toBe(composerBox())
})

test('a message removed elsewhere, or changed elsewhere, says so and keeps the text to copy', async () => {
  const chat = openChat()
  await beginEdit('mine-2')
  typeIn(boxOf('mine-2')!, 'kept words')
  await chat.takeBack('mine-1')
  expect(boxOf('mine-2')!.value).toBe('kept words')
  expect(inEdit('mine-2').getByRole('status').textContent).toContain('This message was removed')
  expect(inEdit('mine-2').queryByRole('button', { name: 'Save and send' })).toBeNull()
  expect(inEdit('mine-2').getByRole('button', { name: 'Copy text' })).toBeDefined()
  fireEvent.keyDown(boxOf('mine-2')!, { key: 'Enter' })
  await press(inEdit('mine-2'), 'Close')
  await press(inEdit('mine-2'), 'Throw away')
  expect(document.querySelector('.bold-edit')).toBeNull()
  expect(chat.server.rewinds).toHaveLength(0)
})

test('a message changed elsewhere says that', async () => {
  const chat = openChat()
  await beginEdit('mine-3')
  typeIn(boxOf('mine-3')!, 'kept words')
  await chat.editElsewhere('mine-3', 'from the phone')
  expect(inEdit('mine-3').getByRole('status').textContent).toContain('changed somewhere else')
  expect(boxOf('mine-3')!.value).toBe('kept words')
})

test('a closed job is opened again from the message, and a failure there keeps the text', async () => {
  const items = conversation()
  const { server } = openChat([...items.slice(0, -1), { ...items.at(-1)!, jobId: 'job-9' }])
  await beginEdit('mine-3')
  server.postFails = { answer: problem(409, 'conflict', 'This job is closed.') }
  await send('mine-3')
  await waitFor(() =>
    expect(inEdit('mine-3').getByRole('button', { name: 'Reopen' })).toBeDefined(),
  )
  await press(inEdit('mine-3'), 'Reopen')
  expect(server.reopened).toEqual(['job-9'])
  await waitFor(() =>
    expect(inEdit('mine-3').getByRole('alert').textContent).toContain('Couldn’t reopen this job'),
  )
  expect(boxOf('mine-3')!.value).toBe('Ask 3')
})

test('only the message being edited is a box, and it has no other buttons', async () => {
  openChat([...conversation(), makeMessage({ id: 'last', parts: says('Last') })])
  await beginEdit('mine-2')
  expect(document.querySelectorAll('.bold-edit')).toHaveLength(1)
  expect(messageRow('mine-2').querySelector('.bold-acts')).toBeNull()
  expect(messageRow('mine-1').querySelector('.bold-acts')).not.toBeNull()
})
