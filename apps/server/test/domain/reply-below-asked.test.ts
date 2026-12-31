import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { settleExchangeTurn } from '../../src/domain/exchanges/settle-turn.ts'
import { stepOfTurn } from '../../src/domain/goals/work/store.ts'
import { appendRunMessage, MessageRunSchema } from '../../src/domain/message-runs.ts'
import { bothEnds, fitReply, LEFT_OUT, MARK_ROOM } from '../../src/domain/said-reply.ts'
import { openingText } from '../../src/domain/score-tasks/opening.ts'
import { world } from '../goals/work-helpers.ts'
import { sayAndGoOn } from '../helpers/go-on-below.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'
import {
  act,
  ask,
  db,
  finish,
  installExchangesHarness,
  pending,
  start,
  tick,
} from './exchanges-helpers.ts'

// NEW RB-10 to RB-12: whoever gave the work gets the turn's last reply, whole and first, and what stands above a message that the agent
// read meanwhile as far as there is room. How a task went is read from the program's own last words alone.

const ABOVE = 'The table is the best one.\n\n'
const BELOW = 'And the docs are done.'
const LONG = `The very start. ${'The table is a good one. '.repeat(176)}\n\n`

describe('a question between agents', () => {
  installExchangesHarness()
  const asked = (...to: string[]) => {
    ask('lead', 'Choose one.')
    const lead = start('lead')
    for (const one of to) act(lead, { action: 'ask', to: one, question: 'Which one?' })
    finish(lead, '')
  }
  const answers = (agent: string, above: string, below: string) => {
    const turn = start(agent, 'claude-code')
    sayAndGoOn(db.sqlite, turn.runId, above, tick())
    if (below) appendRunMessage(db.sqlite, turn.runId, below, tick(), { whole: true })
    finish(turn, below)
  }
  const told = () => pending().find((one) => one.agent_id === 'lead')!.input

  test('its answer is the whole reply', () => {
    asked('builder')
    answers('builder', ABOVE, BELOW)
    expect(told()).toContain('The table is the best one.')
    expect(told().split(BELOW)).toHaveLength(2)
    expect(told()).not.toContain(LEFT_OUT)
  })
  test('however much stands above, the last words arrive, and it says that the start is missing', () => {
    asked('builder')
    answers('builder', LONG, BELOW)
    expect(told()).toContain(`> ${BELOW}`)
    expect(told()).toContain(`> ${LEFT_OUT}`)
    expect(told()).toContain('The table is a good one.')
    expect(told()).not.toContain('The very start.')
  })
  test('a last reply that fills the room by itself is told whole, with the mark', () => {
    asked('builder')
    const full = `${'x'.repeat(3_985)} the end.`
    answers('builder', LONG, full)
    expect(told()).toContain(`> ${full}`)
    expect(told()).toContain(`> ${LEFT_OUT}`)
  })
  test('nothing written after the last message: what stands above is the answer', () => {
    asked('builder')
    answers('builder', ABOVE, '')
    expect(told()).toContain('> The table is the best one.')
  })
  test('the same when several were asked together', () => {
    asked('builder', 'reviewer')
    answers('builder', LONG, BELOW)
    answers('reviewer', LONG, 'Take the list.')
    expect(told()).toContain(`> ${BELOW}`)
    expect(told()).toContain('> Take the list.')
    expect(told().split(LEFT_OUT)).toHaveLength(3)
  })
})

describe('a task', () => {
  let w: ReturnType<typeof taskWorld>
  beforeEach(() => {
    w = taskWorld()
  })
  afterEach(() => w.close())
  /** `above`: what stands above each message that was read meanwhile. `more`: what Score itself adds below it. */
  async function ended(above: readonly string[], below: string, more = '') {
    const { id } = w.create()
    await w.wake()
    const turn = w.dispatch()[0]!
    for (const words of above) w.db.tx((sqlite) => sayAndGoOn(sqlite, turn.runId, words, w.tick()))
    if (below)
      w.db.tx((sqlite) => appendRunMessage(sqlite, turn.runId, below, w.tick(), { whole: true }))
    w.end(turn, 'completed', below)
    if (more)
      w.db.sqlite
        .prepare(
          "UPDATE messages SET parts = json_insert(parts, '$[#]', json(?)) WHERE id = (SELECT message_id FROM message_runs WHERE run_id = ?)",
        )
        .run(JSON.stringify({ kind: 'text', text: more }), turn.runId)
    await w.wake()
    expect(w.errors).toEqual([])
    return w.task(id)
  }
  const DONE = { outcome: 'done', need: null }

  test('says what the whole reply said', async () => {
    expect((await ended([ABOVE], BELOW)).note).toBe(`${ABOVE}${BELOW}`)
  })
  test.each([
    ['the line stands above too', `${ABOVE}TASK DONE`, BELOW, '', `${ABOVE}${BELOW}`],
    ['Score adds a sentence below it', ABOVE, BELOW, 'Score made a summary.', `${ABOVE}${BELOW}`],
    ['a block of code is open above', 'It is:\n```\nmake', BELOW, '', 'It is:\n```\nmake\n\n' + BELOW],
    ['it was only partly done above', 'TASK PARTLY: no docs', BELOW, '', `TASK PARTLY: no docs\n\n${BELOW}`],
  ])('is done when its last words say so: %s', async (_, above, below, more, note) => {
    expect(await ended([above], `${below}\nTASK DONE`, more)).toMatchObject({ ...DONE, note })
  }) // prettier-ignore
  test.each(['The date is the 3rd.', 'I began the export too, but the build fails.'])(
    'isn’t done by a line above once something else was written: %s',
    async (below) => {
      expect(await ended([`${ABOVE}TASK DONE`], below)).toMatchObject({ need: 'unclear' })
    },
  )
  test('went as it said above, when nothing or no other outcome follows', async () => {
    const answer = 'The date is the 3rd.'
    expect(await ended([`${ABOVE}TASK DONE`], '')).toMatchObject({ ...DONE, note: ABOVE.trim() })
    const partly = await ended([ABOVE, 'TASK PARTLY: the docs are missing'], answer)
    expect(partly.outcome).toBe('partly')
    expect(partly.note).toBe(`${ABOVE}the docs are missing\n\n${answer}`)
    // Of two lines above, the last one counts.
    expect(await ended(['TASK DONE', 'TASK PARTLY: the docs'], BELOW)).toMatchObject({
      outcome: 'partly',
    })
  })
  test.each([
    'TASK COULD NOT: the import fails',
    '> TASK DONE',
    'TASK DONE\nTASK DONE',
    'TASK DONE\nbut not all of it.',
  ])('isn’t done by a line above when the last words name an outcome too: %s', async (below) => {
    expect((await ended([`${ABOVE}TASK DONE`], below)).outcome).not.toBe('done')
  })
  test('keeps its last words on the card, however much stands above, and in what the next task is told', async () => {
    const { note } = await ended([LONG], `${BELOW}\nTASK DONE`)
    expect(note!.length).toBeLessThanOrEqual(4_000)
    expect(note!.startsWith(LEFT_OUT)).toBe(true)
    expect(note!.endsWith(BELOW)).toBe(true)
    const next = openingText({
      ...{ key: 'T-2', title: 'Next', body: '', tools: true },
      before: [{ key: 'T-1', title: 'A long name '.repeat(12), note }],
    })
    expect(next).toContain(BELOW)
  })
})

test.each([
  ['the last reply alone, as its agent was told', BELOW, { last: BELOW, above: ABOVE }, BELOW],
  ['the words above when it wrote no other', '', { last: ABOVE, above: '' }, ABOVE],
])('a step of a goal keeps %s', async (_, reply, said, kept) => {
  const w = await world()
  const row = w.sqlite.prepare("SELECT * FROM message_runs WHERE state = 'active'").get()
  const turn = MessageRunSchema.parse(row)
  const end = { status: 'completed', reply, said, coding: true }
  settleExchangeTurn(w.sqlite, turn, turn.message_id, end, '2026-12-29T06:00:00.000Z')
  expect(stepOfTurn(w.sqlite, turn.turn_id)!.reply).toBe(kept)
  await w.close()
})

test('of any reply the end is kept, and the start goes first', () => {
  const words = fc.string({ unit: 'grapheme', maxLength: 60 })
  fc.assert(
    fc.property(words, words, fc.integer({ min: 1, max: 80 }), (above, last, max) => {
      const size = (text: string) => Buffer.byteLength(text)
      const told = fitReply({ last, above }, max, size)
      expect(told.endsWith(last)).toBe(true)
      if (size(last) <= max) expect(size(told)).toBeLessThanOrEqual(max + MARK_ROOM)
      if (above && last && size(`${above}\n\n${last}`) > max)
        expect(told.startsWith(LEFT_OUT)).toBe(true)
      expect(bothEnds(above + last, max + 40).length).toBeLessThanOrEqual(max + 40)
    }),
  )
})
