import { act, fireEvent, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import {
  beginEdit,
  boxOf,
  composerBox,
  editButton,
  inEdit,
  messageRow,
  openChat,
  press,
  problem,
  settle,
  typeIn,
} from './edit-test-helpers.tsx'
import { editOf, otherEditOf, resetEdits } from './edit-store.ts'

// RT.U1-19: whatever a person does while editing, and whatever comes in or goes wrong meanwhile, the message box below keeps
// its draft and the text of an edit goes away only by being sent or by the person's own "Throw away".

afterEach(() => {
  disposeRoomTest()
  resetEdits()
  vi.unstubAllGlobals()
})

const id = fc.constantFrom('mine-1', 'mine-2', 'mine-3')
const words = fc.constantFrom('one', 'two\nlines', 'three words here', ' ', '')
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('edit' as const), id }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('type' as const), text: words }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('below' as const), text: words }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('cancel' as const) }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('answer' as const), throw: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('arrives' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('grows' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('refresh' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('removed' as const), id }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('otherChat' as const) }) },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('send' as const),
      goes: fc.constantFrom('well', 'post', 'postLost', 'rewind', 'rewindLost', 'cannot', 'held'),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('release' as const) }) },
)

const seen = { sent: 0, failed: 0, asked: 0, thrown: 0, away: 0 }

async function run(steps: readonly (typeof step extends fc.Arbitrary<infer T> ? T : never)[]) {
  localStorage.clear()
  resetEdits()
  const chat = openChat()
  const { server } = chat
  await screen.findAllByRole('article')
  let draft = ''
  let away = false
  /** The text the person has put in each open edit. */
  const texts = new Map<string, string>()
  const ids = ['mine-1', 'mine-2', 'mine-3']
  /** The message whose Edit was answered with a question. */
  let asked: string | null = null
  const open = () => ids.find((one) => boxOf(one)) ?? null
  const sentText = (one: string) =>
    server.bodies.some((body) => body.edits === one && body.text === texts.get(one)?.trim())
  const original = (one: string) => `Ask ${one.slice(-1)}`
  const click = async (name: string) => {
    const [button] = screen.queryAllByRole('button', { name })
    if (button) fireEvent.click(button)
    await settle()
    return button !== undefined
  }

  for (const now of steps) {
    // What only the person may do is done here, and noted; everything else must leave the texts alone.
    if (now.do === 'otherChat' || (now.do === 'edit' && away)) {
      fireEvent.click(screen.getByRole('button', { name: 'Other chat' }))
      await settle()
      away = !away
      seen.away += 1
    }
    if (now.do === 'edit' && editButton(now.id)) {
      await beginEdit(now.id)
      if (boxOf(now.id) && !texts.has(now.id)) texts.set(now.id, boxOf(now.id)!.value)
      const question = messageRow(now.id).querySelector(':scope > .bold-edit-question')
      asked = question ? now.id : asked
      if (question) seen.asked += 1
    }
    const at = open()
    const box = at ? boxOf(at) : null
    if (now.do === 'type' && box && !box.readOnly) {
      typeIn(box, now.text)
      texts.set(at!, now.text)
    }
    if (now.do === 'below') typeIn(composerBox(), (draft = now.text))
    if (now.do === 'cancel' && box) {
      fireEvent.keyDown(box, { key: 'Escape' })
      await settle()
    }
    if (now.do === 'answer') {
      if (now.throw && at && inEdit(at).queryByRole('button', { name: 'Throw away' })) {
        await press(inEdit(at), 'Throw away')
        texts.delete(at)
        seen.thrown += 1
      } else if (now.throw && asked) {
        // The question names one other message; its text is what goes.
        const message = server.items.find((item) => item.id === asked)
        const other = message && otherEditOf(message)
        if (await click('Throw away and edit this one')) {
          if (other?.phase === 'open') texts.delete(other.message.id)
          if (boxOf(asked)) texts.set(asked, boxOf(asked)!.value)
          seen.thrown += 1
        }
      } else if (!now.throw) await click('Keep editing')
    }
    if (now.do === 'arrives') await chat.arrives('News', true)
    if (now.do === 'grows') await chat.grows(' and more')
    if (now.do === 'refresh') await chat.refresh()
    if (now.do === 'removed' && server.items.some((item) => item.id === now.id))
      await chat.takeBack(now.id)
    if (now.do === 'send' && at) {
      const failure = problem(503, 'unavailable', 'Restarting.')
      const lost = new Error('offline')
      server.postFails =
        now.goes === 'post'
          ? { answer: failure }
          : now.goes === 'postLost'
            ? { answer: lost, after: true }
            : null
      server.rewindFails =
        now.goes === 'rewind'
          ? { answer: failure }
          : now.goes === 'rewindLost'
            ? { answer: lost, after: true }
            : null
      server.plan.agents =
        now.goes === 'cannot' ? [{ agentId: 'builder', turns: 1, cannot: 'compressed' }] : []
      server.hold = { plan: now.goes === 'held', post: now.goes === 'held' }
      const button = inEdit(at).queryByRole<HTMLButtonElement>('button', { name: 'Save and send' })
      if (button && !button.disabled) {
        fireEvent.click(button)
        await settle()
        await settle()
        if (!editOf(at)) seen.sent += 1
        else if (now.goes !== 'held') seen.failed += 1
      }
      server.hold = { plan: false, post: false }
    }
    if (now.do === 'release') await server.release()

    // The box below: never touched.
    expect(composerBox().value).toBe(draft)
    // One text box for a message, and one message being edited, unless a failure brought another one back.
    for (const [one, text] of [...texts]) {
      const kept = editOf(one)
      if (kept) {
        expect(kept.text).toBe(text)
        // It is on the screen whenever its chat is, except while it goes on being sent without its box.
        if (!away && !kept.away) expect(boxOf(one)?.value).toBe(text)
        continue
      }
      // Gone without being thrown away: it was sent, or there was nothing in it of the person's.
      if (!sentText(one)) expect(text).toBe(original(one))
      texts.delete(one)
    }
  }
  // Whatever was still on its way ends in the message or in its box.
  await server.release()
  await server.release()
  for (const [one, text] of texts)
    if (text !== original(one)) expect(editOf(one)?.text === text || sentText(one)).toBe(true)
  await act(async () => undefined)
}

test('the draft below never changes and an edit’s text is never lost unasked, in any order of events', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 8, maxLength: 24 }), async (steps) => {
      try {
        await run(steps)
      } finally {
        disposeRoomTest()
      }
    }),
    { numRuns: 80 },
  )
  // It went through what it is about.
  for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(0)
}, 90_000)
