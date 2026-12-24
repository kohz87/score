import { z } from 'zod'
import { oneLine, storable } from './texts.ts'
import { AgentIdSchema } from './types.ts'

// Contract section 28 (RT.U2): boards on which people and agents draw at the same moment. A board is never saved whole: every
// act is one small change, and the server gives each its number (`seq`), which counts up by one on that board.

export const BOARD_TEXT_MAX = 2_000
export const BOARD_CHANGES_PER_REQUEST = 50
/** `GET …/changes` gives at most this many; a browser that missed more loads the board anew. */
export const BOARD_CHANGES_PER_PAGE = 500
/** One act of a person, such as pasting many cards, is at most this many changes; one undo takes them back together. */
export const BOARD_CHANGES_PER_STEP = 2_000

export const BoardIdSchema = z.string().min(1).max(100)
export const BoardNameSchema = z.string().overwrite(oneLine).trim().min(1).max(120)
export const BoardTextSchema = z.string().overwrite(storable).max(BOARD_TEXT_MAX)
export const BoardSeqSchema = z.int().positive()

/** Of a card or a connection: made by whoever adds it, and never used a second time. */
export const BoardPartIdSchema = z.uuid()
export const BoardChangeIdSchema = z.uuid()

export const BoardItemKindSchema = z.enum(['sticky', 'box', 'frame', 'image'])
export type BoardItemKind = z.infer<typeof BoardItemKindSchema>
/** The prototype's: yellow, green, pink, violet, blue, and the dark one of frames. */
export const BoardColourSchema = z.enum([
  '#ffd666',
  '#9de3c6',
  '#f9b4c6',
  '#7c6cf2',
  '#2f6fe0',
  '#2a2f39',
])
export type BoardColour = z.infer<typeof BoardColourSchema>

/** The person is always `{ kind: 'person', id: 'you', name: 'You' }`. The server says who it was, never the request. */
export const BoardAuthorSchema = z.object({
  kind: z.enum(['person', 'agent']),
  id: z.string().min(1),
  name: z.string().min(1),
})
export type BoardAuthor = z.infer<typeof BoardAuthorSchema>

const PlaceSchema = z.int().min(0).max(20_000)
/** How long and how high a card may be. */
export const BOARD_SIDE = { min: 20, max: 4_000 }
const SizeSchema = z.int().min(BOARD_SIDE.min).max(BOARD_SIDE.max)

/** The picture of an image: a file of Score's own media store (`POST /api/media`), and its own size in pixels. */
export const BoardImageSchema = z.strictObject({
  mediaId: z.uuid(),
  w: z.int().min(1).max(100_000),
  h: z.int().min(1).max(100_000),
})
export type BoardImage = z.infer<typeof BoardImageSchema>

const within = (at: number, { min, max }: typeof BOARD_SIDE) => Math.min(max, Math.max(min, at))
/**
 * How large an image is on a board when it should be this wide: always in the proportion of its picture. A picture more than 200
 * times as long as it is wide can't be, so its short side gets 20 and there is empty room beside it.
 */
export function boardImageSize({ w, h }: BoardImage, wide: number): { w: number; h: number } {
  const least = Math.max(BOARD_SIDE.min, Math.ceil((BOARD_SIDE.min * w) / h))
  const most = Math.min(BOARD_SIDE.max, Math.floor((BOARD_SIDE.max * w) / h))
  if (least > most)
    return w > h
      ? { w: BOARD_SIDE.max, h: BOARD_SIDE.min }
      : { w: BOARD_SIDE.min, h: BOARD_SIDE.max }
  const width = within(Math.round(wide), { min: least, max: most })
  return { w: width, h: within(Math.round((width * h) / w), BOARD_SIDE) }
}

interface Sides {
  x: number
  y: number
  w: number
  h: number
}
/** Where a card is and how large after a `size` change: what the change doesn't name stays, and the height of an image follows. */
export function boardSized(
  { image, ...card }: Sides & { image?: BoardImage | undefined },
  {
    x = card.x,
    y = card.y,
    w,
    h = card.h,
  }: { w: number } & { [side in 'x' | 'y' | 'h']?: number | undefined },
): Sides {
  return { x, y, ...(image ? boardImageSize(image, w) : { w, h }) }
}

const NewItemSchema = z.strictObject({
  id: BoardPartIdSchema,
  kind: BoardItemKindSchema,
  x: PlaceSchema,
  y: PlaceSchema,
  w: SizeSchema,
  h: SizeSchema,
  colour: BoardColourSchema,
  /** Of an image: its name, which a screen reader hears. */
  text: BoardTextSchema,
  /** An image has it, and nothing else has. */
  image: BoardImageSchema.optional(),
})
/** A card as it is added. Strict, like everything a request holds: an author or a run in it is refused. */
export const BoardNewItemSchema = NewItemSchema.refine(
  ({ kind, image }) => (kind === 'image') === (image !== undefined),
  'An image names its picture, and no other card does.',
).refine(({ image, w, h }) => {
  const size = image && boardImageSize(image, w)
  return !size || (size.w === w && size.h === h)
}, 'An image has the proportion of its picture.')
export type BoardNewItem = z.infer<typeof BoardNewItemSchema>

/**
 * Which card lies on top: the one with the higher number, and no two cards of a board share one. A new sticky or box, and a
 * card that is brought to the front, gets the number of that change; a new frame, and a card that is sent to the back, gets it
 * with a minus. That number counts among the cards with the same `within`; `compareBoardLayers` has the whole order.
 */
export const BoardLayerSchema = z.int()
export const BOARD_WITHIN_MAX = 50
/**
 * Only of a frame that was opened wholly inside an older one: the layer of that frame, after the `within` that it has itself. So
 * the new frame lies just above the older one, under everything that is above that.
 */
const WithinSchema = z.array(BoardLayerSchema).min(1).max(BOARD_WITHIN_MAX).optional()

export const BoardItemSchema = z.object({
  ...NewItemSchema.shape,
  /** The number of the change that last set the text. */
  textRev: BoardSeqSchema,
  layer: BoardLayerSchema,
  within: WithinSchema,
  by: BoardAuthorSchema,
})
export type BoardItem = z.infer<typeof BoardItemSchema>

export const BoardLinkSchema = z.object({
  id: BoardPartIdSchema,
  from: BoardPartIdSchema,
  to: BoardPartIdSchema,
  by: BoardAuthorSchema,
})
export type BoardLink = z.infer<typeof BoardLinkSchema>

export const BoardChangeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add'), item: BoardNewItemSchema }),
  z.strictObject({
    type: z.literal('move'),
    id: BoardPartIdSchema,
    x: PlaceSchema,
    y: PlaceSchema,
  }),
  /**
   * What isn't named stays (`boardSized`). `x` and `y` come with it when the left or the upper side was pulled. The height of an
   * image follows its width, whatever `h` says, so no request can bend a picture.
   */
  z.strictObject({
    type: z.literal('size'),
    id: BoardPartIdSchema,
    w: SizeSchema,
    h: SizeSchema.optional(),
    x: PlaceSchema.optional(),
    y: PlaceSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('text'),
    id: BoardPartIdSchema,
    text: BoardTextSchema,
    /** The `textRev` of the text that was on the screen when the person or agent began to change it. */
    baseRev: BoardSeqSchema,
  }),
  /** Brings the card in front of all others, or behind them. */
  z.strictObject({
    type: z.literal('layer'),
    id: BoardPartIdSchema,
    to: z.enum(['front', 'back']),
  }),
  /** Takes the card's connections with it, in the same change. */
  z.strictObject({ type: z.literal('delete'), id: BoardPartIdSchema }),
  z
    .strictObject({
      type: z.literal('connect'),
      id: BoardPartIdSchema,
      from: BoardPartIdSchema,
      to: BoardPartIdSchema,
    })
    .refine((link) => link.from !== link.to, 'A card can’t be connected to itself.'),
  z.strictObject({ type: z.literal('disconnect'), id: BoardPartIdSchema }),
])
export type BoardChange = z.infer<typeof BoardChangeSchema>

/** The layer that a change with this number gives its card; null when it leaves the layer alone. An undo gives back the old one. */
export function boardLayerOf(change: BoardChange, seq: number): number | null {
  // A frame goes round cards that are there already: in front of them it would take their clicks.
  if (change.type === 'add') return change.item.kind === 'frame' ? -seq : seq
  if (change.type === 'layer') return change.to === 'front' ? seq : -seq
  return null
}

type Layered = Pick<BoardItem, 'layer' | 'within'>
/** Under 0 when `a` lies under `b`. A frame comes before those that were opened in it, and these before whatever is above it. */
export function compareBoardLayers(a: Layered, b: Layered): number {
  if (!a.within && !b.within) return a.layer - b.layer
  const [one, other] = [a, b].map(({ within = [], layer }) => [...within, layer]) as [
    number[],
    number[],
  ]
  const at = one.findIndex((layer, index) => layer !== other[index])
  if (at < 0) return one.length - other.length
  return at < other.length ? one[at]! - other[at]! : 1
}

/** The `within` that this change gives its card, on a board with these items. An undo gives back the old one. */
export function boardWithinOf(
  change: BoardChange,
  items: Iterable<Layered & Pick<BoardItem, 'kind' | 'x' | 'y' | 'w' | 'h'>>,
): number[] | undefined {
  if (change.type !== 'add' || change.item.kind !== 'frame') return undefined
  const { x, y, w, h } = change.item
  let under: Layered | undefined
  for (const item of items) {
    const around =
      x >= item.x && y >= item.y && x + w <= item.x + item.w && y + h <= item.y + item.h
    if (item.kind === 'frame' && around && (!under || compareBoardLayers(item, under) > 0))
      under = item
  }
  // Deeper than that it opens under the frame it is in, as every new frame did before.
  return under && [...(under.within ?? []), under.layer].slice(0, BOARD_WITHIN_MAX)
}

export const BoardChangeRequestSchema = z.strictObject({
  /** The same id again gets the first answer: that is how a lost answer is asked for once more. */
  changeId: BoardChangeIdSchema,
  change: BoardChangeSchema,
})
export type BoardChangeRequest = z.infer<typeof BoardChangeRequestSchema>

export const BoardChangeResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('applied'), seq: BoardSeqSchema }),
  /** Somebody else set the text since `baseRev`. Nothing was changed. */
  z.object({
    status: z.literal('conflict'),
    current: BoardTextSchema,
    currentRev: BoardSeqSchema,
    by: BoardAuthorSchema,
  }),
  /** Somebody deleted the card or connection, or one end of it. */
  z.object({ status: z.literal('gone') }),
  /** `reason` is a sentence for the person. */
  z.object({ status: z.literal('refused'), reason: z.string().min(1) }),
])
export type BoardChangeResult = z.infer<typeof BoardChangeResultSchema>

export const StoredBoardChangeSchema = z.object({
  boardId: BoardIdSchema,
  seq: BoardSeqSchema,
  /** The request's, or one the server made for a change of an undo. */
  changeId: z.string().min(1).max(100),
  change: BoardChangeSchema,
  by: BoardAuthorSchema,
  /** Of an undo that put a card or a connection back: whose it was and is again. Null: it is `by`'s. */
  owner: BoardAuthorSchema.nullable(),
  /** Of an `add` or a `layer`: the card's layer from now on (an undo gives back the old one). Null for the others. */
  layer: BoardLayerSchema.nullable(),
  /** Goes with `layer`. */
  within: WithinSchema,
  /** The run in which an agent made the change; undo takes it. */
  runId: z.string().min(1).nullable(),
  at: z.iso.datetime(),
  /** The number of the change that this one takes back. */
  undoes: BoardSeqSchema.nullable(),
})
export type StoredBoardChange = z.infer<typeof StoredBoardChangeSchema>

export const BoardSummarySchema = z.object({
  id: BoardIdSchema,
  name: BoardNameSchema,
  /** The number of its last change; 0 for a board nobody has drawn on. */
  seq: z.int().nonnegative(),
  items: z.int().nonnegative(),
})
export type BoardSummary = z.infer<typeof BoardSummarySchema>
export const BoardListSchema = z.object({ boards: z.array(BoardSummarySchema) })
export type BoardList = z.infer<typeof BoardListSchema>

/** The whole board and its `seq`, read in one transaction. The order of the two lists means nothing. */
export const BoardSchema = z.object({
  ...BoardSummarySchema.shape,
  items: z.array(BoardItemSchema),
  links: z.array(BoardLinkSchema),
})
export type Board = z.infer<typeof BoardSchema>

/** `POST /api/boards` and `PATCH /api/boards/:id`. */
export const BoardNameRequestSchema = z.strictObject({ name: BoardNameSchema })
export type BoardNameRequest = z.infer<typeof BoardNameRequestSchema>

export const BoardChangesSchema = z.object({
  /** The board's number now. */
  seq: z.int().nonnegative(),
  /** Load the board anew; `changes` is empty then. */
  reset: z.boolean(),
  changes: z.array(StoredBoardChangeSchema).max(BOARD_CHANGES_PER_PAGE),
})
export type BoardChanges = z.infer<typeof BoardChangesSchema>

export const BoardChangesRequestSchema = z.strictObject({
  changes: z.array(BoardChangeRequestSchema).min(1).max(BOARD_CHANGES_PER_REQUEST),
})
export type BoardChangesRequest = z.infer<typeof BoardChangesRequestSchema>
/** One result for each change, in the order of the request. */
export const BoardChangesResponseSchema = z.object({
  seq: z.int().nonnegative(),
  results: z.array(BoardChangeResultSchema).min(1).max(BOARD_CHANGES_PER_REQUEST),
})
export type BoardChangesResponse = z.infer<typeof BoardChangesResponseSchema>

/** One change of the caller, all changes of one act of theirs, or everything that one run of an agent did. */
export const BoardUndoRequestSchema = z.union([
  z.strictObject({ changeId: BoardChangeIdSchema, seq: BoardSeqSchema }),
  z.strictObject({
    changeId: BoardChangeIdSchema,
    seqs: z.array(BoardSeqSchema).min(1).max(BOARD_CHANGES_PER_STEP),
  }),
  z.strictObject({ changeId: BoardChangeIdSchema, runId: z.string().min(1).max(200) }),
])
export type BoardUndoRequest = z.infer<typeof BoardUndoRequestSchema>
export const BoardUndoResponseSchema = z.object({
  seq: z.int().nonnegative(),
  /** The numbers of the changes that were taken back. */
  undone: z.array(BoardSeqSchema),
  /** Those that stayed, each with a sentence that says why. */
  stayed: z.array(z.object({ seq: BoardSeqSchema, reason: z.string().min(1) })),
})
export type BoardUndoResponse = z.infer<typeof BoardUndoResponseSchema>

/** The chat that a board has with one agent: `POST …/chats` makes it when there is none. */
export const BoardChatRequestSchema = z.strictObject({ agentId: AgentIdSchema })

/** `board.changed`: changes of one board, in the order of their numbers. */
export const BoardChangedSchema = z.object({
  boardId: BoardIdSchema,
  changes: z.array(StoredBoardChangeSchema).min(1).max(BOARD_CHANGES_PER_REQUEST),
})
export type BoardChanged = z.infer<typeof BoardChangedSchema>
/** `board.upserted`: a board was made, renamed or deleted. */
export const BoardUpsertedSchema = z.object({
  id: BoardIdSchema,
  name: BoardNameSchema,
  deleted: z.boolean(),
})
export type BoardUpserted = z.infer<typeof BoardUpsertedSchema>
