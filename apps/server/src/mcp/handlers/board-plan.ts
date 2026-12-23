import { randomUUID } from 'node:crypto'
import {
  BoardPartIdSchema,
  BoardTextSchema,
  type Board,
  type BoardChange,
  type BoardChangeRequest,
  type BoardColour,
  type BoardItem,
} from '@score/contract'
import { z } from 'zod'
import { createPlaces, type Size } from '../../domain/boards/place.ts'
import { redactKeys } from '../../redact-keys.ts'

// What an agent asks for, turned into changes of the board. Pure but for the new ids.

export const COLOURS = {
  yellow: '#ffd666',
  green: '#9de3c6',
  pink: '#f9b4c6',
  violet: '#7c6cf2',
  blue: '#2f6fe0',
  dark: '#2a2f39',
} as const satisfies Record<string, BoardColour>
const LOOKS = {
  sticky: { colour: 'yellow', w: 180, h: 80 },
  box: { colour: 'blue', w: 180, h: 80 },
  frame: { colour: 'dark', w: 260, h: 200 },
} as const

const Place = z.int().min(0).max(20_000)
const Length = z.int().min(20).max(4_000)
/** An id is longer, so no name hides a card of the board. */
const Name = z.string().regex(/^[A-Za-z0-9_-]{1,30}$/, 'Use at most 30 letters, digits, "_" or "-"')
const Ref = z.string().min(1).max(100)
/** Not an image: an agent can't see one, and only a person adds one. */
const Kind = z.enum(['sticky', 'box', 'frame'])
const Colour = z.enum(['yellow', 'green', 'pink', 'violet', 'blue', 'dark'])

/** As the model is told of it: flat, because not every vendor takes a choice of objects. */
export const WishSchema = z.strictObject({
  type: z.enum(['add', 'text', 'move', 'connect', 'disconnect', 'front', 'back', 'delete']),
  name: Name.optional(),
  card: Ref.optional(),
  kind: Kind.optional(),
  colour: Colour.optional(),
  text: BoardTextSchema.optional(),
  x: Place.optional(),
  y: Place.optional(),
  w: Length.optional(),
  h: Length.optional(),
  from: Ref.optional(),
  to: Ref.optional(),
})
export type Wish = z.infer<typeof WishSchema>

const OneCard = { card: Ref }
const TwoCards = { from: Ref, to: Ref }
const { name, kind, colour, x, y, w, h } = WishSchema.shape
/** Which fields each kind of change has. */
const ExactWish = z.discriminatedUnion('type', [
  z
    .strictObject({
      ...{ type: z.literal('add'), text: BoardTextSchema },
      ...{ name, kind, colour, x, y, w, h },
    })
    .refine((wish) => (wish.x === undefined) === (wish.y === undefined)),
  z.strictObject({ type: z.literal('text'), ...OneCard, text: BoardTextSchema }),
  z.strictObject({ type: z.literal('move'), ...OneCard, x: Place, y: Place }),
  z.strictObject({ type: z.literal('connect'), ...TwoCards }),
  z.strictObject({ type: z.literal('disconnect'), ...TwoCards }),
  z.strictObject({ type: z.literal('front'), ...OneCard }),
  z.strictObject({ type: z.literal('back'), ...OneCard }),
  z.strictObject({ type: z.literal('delete'), ...OneCard }),
])
type AddWish = Extract<z.infer<typeof ExactWish>, { type: 'add' }>
const NEEDS: Record<Wish['type'], string> = {
  add: '`add` takes `text`, and may take `name`, `kind`, `colour`, `x` with `y`, `w` and `h`',
  text: '`text` takes `card` and `text`',
  move: '`move` takes `card`, `x` and `y`',
  connect: '`connect` takes `from` and `to`',
  disconnect: '`disconnect` takes `from` and `to`',
  front: '`front` takes `card`',
  back: '`back` takes `card`',
  delete: '`delete` takes `card`',
}

export const READ_FIRST =
  'Not done: you haven’t read this text. Read the board first, then ask again.'
export const NOT_THERE = 'Not done: this card isn’t on the board.'
const NO_CARD =
  'Not done: use the id of a card, as boards.read gives it, or the name of a card you add in this call.'

export type Step =
  /** Nothing goes to the board. */
  | { do: 'say'; said: string }
  /** The text is another one than the agent read, so it is shown instead. */
  | { do: 'show'; card: BoardItem }
  /** `card`: whose text the agent knows once this is done. */
  | { do: 'send'; request: BoardChangeRequest; said: string; card?: string }

/** `seen`: the revision of a card's text that the agent has read. */
export function planOf(
  board: Board,
  wishes: readonly Wish[],
  seen: (cardId: string) => number | undefined,
): Step[] {
  const standing = new Map(board.items.map((item) => [item.id, item]))
  const places = createPlaces(board.items)
  const links = board.links.map(({ id, from, to }) => ({ id, from, to }))
  const exact = wishes.map((wish) => ExactWish.safeParse(wish).data)

  // The ids first, so that a card can name one that is added after it.
  const named = new Map<string, string>()
  const added = new Map<string, { wish: AddWish; size: Size }>()
  const idAt = exact.map((wish) => {
    if (wish?.type !== 'add' || (wish.name !== undefined && named.has(wish.name))) return null
    const id = randomUUID()
    if (wish.name !== undefined) named.set(wish.name, id)
    const look = LOOKS[wish.kind ?? 'sticky']
    added.set(id, { wish, size: { w: wish.w ?? look.w, h: wish.h ?? look.h } })
    return id
  })
  const idOf = (ref: string): string | null =>
    named.get(ref) ?? (BoardPartIdSchema.safeParse(ref).success ? ref : null)

  const spots = new Map<string, { x: number; y: number } | null>()
  /** The card that a new one goes beside: the one before it, else one after it that has its place already. */
  function neighbour(id: string): string | null {
    for (const end of ['from', 'to'] as const)
      for (const wish of exact) {
        if (wish?.type !== 'connect') continue
        const other = idOf(wish[end])
        if (other === null || other === id || idOf(wish[end === 'from' ? 'to' : 'from']) !== id)
          continue
        if (end === 'from' && added.has(other)) placeOf(other)
        if (standing.has(other) || spots.get(other)) return other
      }
    return null
  }
  function placeOf(id: string): { x: number; y: number } | null {
    const known = spots.get(id)
    if (known !== undefined) return known
    const { wish, size } = added.get(id)!
    // For the time it takes: cards connected in a ring would ask each other for ever.
    spots.set(id, null)
    let spot: { x: number; y: number } | null
    if (wish.x !== undefined && wish.y !== undefined) spot = { x: wish.x, y: wish.y }
    else {
      const beside = neighbour(id)
      spot = beside === null ? places.free(size) : places.beside(beside, size)
    }
    spots.set(id, spot)
    if (spot) places.put({ id, kind: wish.kind ?? 'sticky', ...spot, ...size })
    return spot
  }

  const say = (said: string): Step => ({ do: 'say', said })
  const send = (change: BoardChange, said: string, card?: string): Step => ({
    ...{ do: 'send', request: { changeId: randomUUID(), change }, said },
    ...(card === undefined ? {} : { card }),
  })
  const typed = new Set<string>()
  return exact.map((wish, index): Step => {
    if (!wish) return say(`Not done: ${NEEDS[wishes[index]!.type]}, and nothing else.`)
    switch (wish.type) {
      case 'add': {
        const id = idAt[index]
        if (!id) return say('Not done: another card in this call has this name.')
        const spot = placeOf(id)
        if (!spot) return say('Not done: there is no free place left. Give `x` and `y`.')
        const look = wish.kind ?? 'sticky'
        const text = redactKeys(wish.text)
        const item = {
          ...{ id, kind: look, ...spot, ...added.get(id)!.size, text },
          colour: COLOURS[wish.colour ?? LOOKS[look].colour],
        }
        const who = wish.name === undefined ? '' : ` ${wish.name}`
        const said = `Added${who} as ${id} at ${spot.x},${spot.y}.${withoutKey(text, wish.text)}`
        return send({ type: 'add', item }, said, id)
      }
      case 'connect': {
        const [from, to] = [idOf(wish.from), idOf(wish.to)]
        if (from === null || to === null) return say(NO_CARD)
        if (from === to) return say('Not done: a card can’t be connected to itself.')
        const id = randomUUID()
        if (!links.some((link) => link.from === from && link.to === to))
          links.push({ id, from, to })
        return send({ type: 'connect', id, from, to }, 'Connected.')
      }
      case 'disconnect': {
        const [from, to] = [idOf(wish.from), idOf(wish.to)]
        if (from === null || to === null) return say(NO_CARD)
        const at = links.findIndex((link) => link.from === from && link.to === to)
        if (at < 0) return say('Not done: there is no connection from the one card to the other.')
        return send({ type: 'disconnect', id: links.splice(at, 1)[0]!.id }, 'Disconnected.')
      }
    }
    const id = idOf(wish.card)
    if (id === null) return say(NO_CARD)
    const card = standing.get(id)
    if (!card && !added.has(id)) return say(NOT_THERE)
    switch (wish.type) {
      case 'move':
        places.move(id, wish)
        return send({ type: 'move', id, x: wish.x, y: wish.y }, 'Moved.')
      case 'front':
      case 'back':
        return send({ type: 'layer', id, to: wish.type }, `Put to the ${wish.type}.`)
      case 'delete': {
        const rev = card && seen(id)
        if (card && rev === undefined) return say(READ_FIRST)
        if (card && rev !== card.textRev) return { do: 'show', card }
        return send({ type: 'delete', id }, 'Deleted, with its connections.')
      }
      case 'text': {
        if (!card) return say('Not done: give the text with the `add` of this card.')
        if (typed.has(id)) return say('Not done: a call can set the text of a card once.')
        typed.add(id)
        const baseRev = seen(id)
        if (baseRev === undefined) return say(READ_FIRST)
        if (redactKeys(card.text) !== card.text)
          return say(
            'Not done: there is a key in this text that you can’t see, so you can’t replace it.',
          )
        const text = redactKeys(wish.text)
        const said = `Text changed.${withoutKey(text, wish.text)}`
        return send({ type: 'text', id, text, baseRev }, said, id)
      }
    }
  })
}

const withoutKey = (kept: string, given: string) =>
  kept === given ? '' : ' A key was taken out of the text.'
