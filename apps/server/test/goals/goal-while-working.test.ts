import { expect, test } from 'vitest'
import { calls, db, setupCodingRuntime } from '../runtimes/coding-runtime-helpers.ts'
import {
  allQuiet,
  directOf,
  newGoal,
  press,
  read,
  roomWithOutsider,
  turnRows,
  write,
} from './room-helpers.ts'

// NEW GR-4, NEW GR-5: /goal is only ever a command, and what is written to a goal is the goal's alone.

setupCodingRuntime()

const WORK = '[fixture:slowstale] work'
const PLACES = [
  ['a room', async () => ({ chat: await roomWithOutsider(undefined, 'coder'), to: '@mason ' })],
  [
    'a direct chat',
    async () => (await roomWithOutsider(), { chat: await directOf('coder'), to: '' }),
  ],
] as const

test.each(PLACES)(
  '“/goal” while an agent works makes the card at once, and no agent ever gets it: %s',
  async (_, place) => {
    const { chat, to } = await place()
    expect((await write(chat, `${to}${WORK}`)).statusCode).toBe(200)
    expect(turnRows()).toMatchObject([{ state: expect.stringMatching(/pending|active/) }])
    const { id } = await newGoal(chat, '/goal Tidy the list')
    expect(await read(id)).toMatchObject({ state: 'filling', orders: { text: 'Tidy the list' } })
    await allQuiet()
    expect(turnRows()).toHaveLength(1)
    // Nor by what a later turn is told of the chat.
    await write(chat, `${to}And now?`)
    await allQuiet()
    expect(turnRows()).toHaveLength(2)
    expect(
      calls()
        .map(({ prompt }) => prompt)
        .join(),
    ).not.toContain('/goal')
  },
)

test('a refused turn during a goal gives nobody the words before it, nor the command', async () => {
  const room = await roomWithOutsider(undefined, 'coder')
  await write(room, '@mason first')
  await allQuiet()
  const { id } = await newGoal(room)
  expect((await press(id, 'start', { version: 1 })).statusCode).toBe(200)
  for (const text of ['one', 'two', 'three']) await write(room, text)
  const before = turnRows().length
  await write(room, '/model sonnet now')
  await allQuiet()
  const answered = turnRows()
    .slice(before)
    .map(({ parent_message_id: of }) =>
      String(db.sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(of)!['parts']),
    )
  for (const parts of answered) expect(parts).toContain('/model')
  expect(answered.length).toBeLessThanOrEqual(1)
  const words = db.sqlite
    .prepare('SELECT text FROM goal_words')
    .all()
    .map(({ text }) => text)
  expect(words.slice(0, 3)).toEqual(['one', 'two', 'three'])
  // The end of the goal hands none of them to the lead either.
  await press(id, 'end')
  await write(room, '@mason [fixture:error] x')
  await allQuiet()
  expect(
    turnRows()
      .map(({ input }) => input)
      .join(),
  ).not.toMatch(/\/goal|\bone\b|\bthree\b/)
})
