import { BoardChangeSchema, BoardNewItemSchema, type BoardImage } from '@score/contract'
import { z } from 'zod'
import type { Card, Line } from './apply.ts'

// The rows of boards as they are read, checked.

const WhoSchema = z.object({ kind: z.enum(['person', 'agent']), id: z.string() })
const Seq = z.number()
const json = <T>(schema: z.ZodType<T>) =>
  z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(schema)

/** `within` stands in the history, with the change that chose the layer (`Before` in apply.ts). Only frames have one. */
export const CARD_COLUMNS = `id, kind, x, y, w, h, colour, text, pos_seq AS posSeq, text_seq AS textSeq, layer,
  layer_seq AS layerSeq, size_seq AS sizeSeq, media_id AS mediaId, image_w AS imageW, image_h AS imageH, by_kind AS byKind, by_id AS byId, deleted_seq AS deletedSeq,
  CASE kind WHEN 'frame' THEN (SELECT json_extract(c.before, '$.within') FROM board_changes c
    WHERE c.board_id = board_items.board_id AND c.seq = board_items.layer_seq) END AS within`
export const LINE_COLUMNS = `id, from_id AS "from", to_id AS "to", by_kind AS byKind, by_id AS byId, deleted_seq AS deletedSeq`

const Within = z.array(z.number())
/** As SQL gives it: null for none. */
const WithinCell = json(Within)
  .nullable()
  .transform((within) => within ?? undefined)

const By = { byKind: WhoSchema.shape.kind, byId: z.string() }
const Stand = { posSeq: Seq, textSeq: Seq, layer: z.number(), layerSeq: Seq }
const { image: Image, ...Fields } = BoardNewItemSchema.shape
const CardRow = z.object({
  ...{ ...Fields, ...Stand, ...By, deletedSeq: Seq.nullable(), sizeSeq: Seq.nullable() },
  ...{
    mediaId: z.string().nullable(),
    imageW: z.number().nullable(),
    imageH: z.number().nullable(),
  },
  within: WithinCell,
  /** Only asked where the author of a text can matter. */
  ...{ textByKind: By.byKind.optional(), textById: z.string().optional() },
})
const Ends = { id: z.string(), from: z.string(), to: z.string() }
const LineRow = z.object({ ...Ends, ...By, deletedSeq: Seq.nullable() })

export function cardOf(row: unknown): Card {
  const { byKind, byId, textByKind = byKind, textById = byId, ...rest } = CardRow.parse(row)
  const { mediaId, imageW, imageH, sizeSeq, ...card } = rest
  // The table has all four of an image, and none of anything else.
  const image: BoardImage | undefined =
    mediaId === null ? undefined : Image.parse({ mediaId, w: imageW, h: imageH })
  return {
    ...{ ...card, ...(image && { image, sizeSeq: sizeSeq! }) },
    ...{ by: { kind: byKind, id: byId }, textBy: { kind: textByKind, id: textById } },
  }
}

export function lineOf(row: unknown): Line {
  const { byKind, byId, ...line } = LineRow.parse(row)
  return { ...line, by: { kind: byKind, id: byId }, seq: 0 }
}

/** `before` of a stored change. */
export const BeforeSchema = json(
  z.object({
    card: z
      .object({
        ...{ ...BoardNewItemSchema.shape, ...Stand, sizeSeq: Seq, within: Within },
        ...{ by: WhoSchema, textBy: WhoSchema, deletedSeq: Seq.nullable() },
      })
      .partial()
      .optional(),
    lines: z.array(z.object({ ...Ends, by: WhoSchema })).optional(),
    within: Within.optional(),
  }),
)

export const ChangeRowSchema = z.object({
  ...{ seq: Seq, changeId: z.string(), change: json(BoardChangeSchema) },
  ...{ undoes: Seq.nullable(), ...By, runId: z.string().nullable(), at: z.string() },
  within: WithinCell,
})
export type ChangeRow = z.infer<typeof ChangeRowSchema>
