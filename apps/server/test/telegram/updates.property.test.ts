import fc from 'fast-check'
import { expect, test } from 'vitest'
import { readUpdate } from '../../src/telegram/updates.ts'

// RT.U5-2 a and e: whatever comes is read or counted, and only one shape of it is somebody's.

const ME = 4711
const plain = {
  message_id: 7,
  date: 1_798_000_000,
  from: { id: ME, is_bot: false, first_name: 'Sam' },
  chat: { id: ME, type: 'private' },
  text: 'Hello',
}
const junk = fc.oneof(
  fc.jsonValue(),
  fc.constantFrom(null, undefined, -1, 1e300, '', [], {}, true, 2 ** 53),
)

test('any update is read without an error, and keeps its number', () => {
  fc.assert(
    fc.property(
      fc.nat(),
      fc.constantFrom('message', 'edited_message', 'callback_query', 'unknown_thing'),
      fc.dictionary(
        fc.constantFrom(...Object.keys(plain), 'caption', 'photo', 'document', 'quote', 'data', 'id', 'message', 'media_group_id', 'reply_to_message'), // prettier-ignore
        junk,
      ),
      fc.boolean(),
      (id, kind, odd, whole) => {
        const update = readUpdate({ update_id: id, [kind]: whole ? { ...plain, ...odd } : odd })
        expect(update.id).toBe(id)
        if (kind === 'unknown_thing') expect(update.what).toBe('other')
        // Its moment can be written down, whatever was sent as one.
        if ('sentAt' in update && update.sentAt !== null)
          expect(() => new Date(update.sentAt!).toISOString()).not.toThrow()
      },
    ),
    { numRuns: 3000 },
  )
  for (const odd of [
    null,
    7,
    'x',
    [],
    {},
    { update_id: 'x' },
    { update_id: -1 },
    { update_id: 1.5 },
  ])
    expect(readUpdate(odd)).toEqual({ id: null, what: 'broken' })
})

test('only a person in the private chat with the bot is somebody', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(ME, 5, -5),
      fc.constantFrom(ME, 5, -100),
      fc.constantFrom('private', 'group', 'supergroup', 'channel', 'secret'),
      fc.boolean(),
      fc.constantFrom('message', 'edited_message', 'callback_query'),
      (from, chat, type, bot, kind) => {
        const sender = { id: from, is_bot: bot, first_name: 'Sam' }
        const place = { id: chat, type }
        const message = { ...plain, from: sender, chat: place }
        const press = { id: 'p', from: sender, message: { message_id: 7, chat: place }, data: 'x' }
        const update = readUpdate({ update_id: 1, [kind]: kind === 'callback_query' ? press : message }) // prettier-ignore
        const who = 'who' in update ? update.who : null
        expect(who).toBe(!bot && type === 'private' && from === chat && from > 0 ? from : null)
      },
    ),
  )
})

test('others’ words are never the person’s own', () => {
  const said = (more: object) => {
    const { what } = readUpdate({ update_id: 1, message: { ...plain, ...more } })
    return what as { text: string; strangers: string; passedOn: boolean; unread: boolean }
  }
  expect(said({})).toMatchObject({ text: 'Hello', strangers: '', passedOn: false })
  for (const mark of ['forward_origin', 'via_bot'])
    expect(said({ [mark]: {} })).toMatchObject({ text: '', strangers: 'Hello', passedOn: true })
  const quote = { quote: { text: 'Theirs' }, external_reply: {} }
  expect(said(quote)).toMatchObject({ text: 'Hello', strangers: 'Theirs', passedOn: false })
  for (const kind of ['voice', 'sticker', 'poll', 'video', 'location', 'contact'])
    expect(said({ text: undefined, [kind]: {} }).unread).toBe(true)
})
