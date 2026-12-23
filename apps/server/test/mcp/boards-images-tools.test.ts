import { boardImageSize, BoardSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { PERSON } from '../../src/domain/boards/apply.ts'
import { insertRow } from '../db-helpers.ts'
import { asked, card, PICTURES } from '../domain/boards/helpers.ts'
import { AT, engineSuite } from '../score/engine-helpers.ts'
import { ownWorld, type OwnWorld } from '../score/own-tools-helpers.ts'

// U2-8f: an agent works with the images of a board as with cards, knows that it can't see them, and adds none.

engineSuite()
let world: OwnWorld
let board: string
const image = PICTURES[0]!
const plan = card({
  ...{ kind: 'image', text: 'Floor plan', image, ...boardImageSize(image, 480) },
})
const note = card({ x: 700, text: 'Draft notes' })
beforeEach(async () => {
  world = await ownWorld()
  board = (await world.boards.make('Release 2.4 plan')).id
  insertRow(world.db.sqlite, 'media', {
    ...{ id: image.mediaId, sha256: 'a'.repeat(64), content_type: 'image/png', size: 9 },
    ...{ created_at: AT, last_used_at: AT, refs: 0 },
  })
  const { results } = await world.boards.change(
    board,
    [plan, note].map((item) => asked({ type: 'add', item })),
    PERSON,
    null,
  )
  expect(results.map(({ status }) => status)).toEqual(['applied', 'applied'])
})
afterEach(() => world.close())

const ask = async (way: 'own' | 'mcp', name: 'boards.read' | 'boards.change', args = {}) => {
  const { state, text } = await world[way](name, { board, ...args })
  const answer = JSON.parse(state === 'ok' ? text : '{}') as { content?: unknown }
  return { state, text, answer: (answer.content ?? answer) as Record<string, string[]> }
}
const draw = (way: 'own' | 'mcp', ...changes: object[]) => ask(way, 'boards.change', { changes })
const now = () => BoardSchema.parse(world.boards.read(board))

test.each(['own', 'mcp'] as const)(
  'by %s it reads, moves, connects, renames and deletes one',
  async (way) => {
    const { answer, text } = await ask(way, 'boards.read')
    const line = answer['cards']!.find((one) => one.startsWith(plan.id))
    expect(line).toContain('at 60,90 size 480x270 by the person')
    expect(line).toContain('image (a picture you can’t see, only its name)')
    expect(line).toMatch(/: Floor plan$/)
    // Not where the file is: no tool could open it.
    expect(text).not.toContain(image.mediaId)

    const { answer: done } = await draw(
      way,
      { type: 'move', card: plan.id, x: 100, y: 200 },
      { type: 'connect', from: note.id, to: plan.id },
      { type: 'text', card: plan.id, text: 'Ground floor' },
    )
    expect(done['results']).toEqual(['Moved.', 'Connected.', 'Text changed.'])
    expect(now().items.find(({ id }) => id === plan.id)).toMatchObject({
      ...{ x: 100, y: 200, w: 480, h: 270, text: 'Ground floor', image },
    })
    expect((await ask(way, 'boards.read')).answer['connections']).toEqual([
      `${note.id} -> ${plan.id}`,
    ])
    expect((await draw(way, { type: 'delete', card: plan.id })).answer['results']).toEqual([
      'Deleted, with its connections.',
    ])
    expect(now().items.map(({ id }) => id)).toEqual([note.id])
  },
)

test.each(['own', 'mcp'] as const)('by %s it can’t add one, by any words', async (way) => {
  const before = now()
  for (const more of [{ kind: 'image' }, { kind: 'image', image }, { image }, { mediaId: 'x' }]) {
    const { state, answer } = await draw(way, { type: 'add', text: 'x', ...more })
    if (state === 'ok') expect(answer['results']![0]).toMatch(/^Not done: /)
  }
  expect(now()).toEqual(before)
})
