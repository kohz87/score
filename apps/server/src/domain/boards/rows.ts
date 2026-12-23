import { BoardChangeSchema, BoardNewItemSchema } from '@score/contract'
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

export const CARD_COLUMNS = `id, kind, x, y, w, h, colour, text, pos_seq AS posSeq, text_seq AS textSeq, layer,
  layer_seq AS layerSeq, by_kind AS byKind, by_id AS byId, deleted_seq AS deletedSeq`
export const LINE_COLUMNS = `id, from_id AS "from", to_id AS "to", by_kind AS byKind, by_id AS byId, deleted_seq AS deletedSeq`

const By = { byKind: WhoSchema.shape.kind, byId: z.string() }
const Stand = { posSeq: Seq, textSeq: Seq, layer: z.number(), layerSeq: Seq }
const CardRow = z.object({
  ...{ ...BoardNewItemSchema.shape, ...Stand, ...By, deletedSeq: Seq.nullable() },
  /** Only asked where the author of a text can matter. */
  ...{ textByKind: By.byKind.optional(), textById: z.string().optional() },
})
const Ends = { id: z.string(), from: z.string(), to: z.string() }
const LineRow = z.object({ ...Ends, ...By, deletedSeq: Seq.nullable() })

export function cardOf(row: unknown): Card {
  const { byKind, byId, textByKind = byKind, textById = byId, ...card } = CardRow.parse(row)
  return { ...card, by: { kind: byKind, id: byId }, textBy: { kind: textByKind, id: textById } }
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
        ...{ ...BoardNewItemSchema.shape, ...Stand },
        ...{ by: WhoSchema, textBy: WhoSchema, deletedSeq: Seq.nullable() },
      })
      .partial()
      .optional(),
    lines: z.array(z.object({ ...Ends, by: WhoSchema })).optional(),
  }),
)

export const ChangeRowSchema = z.object({
  ...{ seq: Seq, changeId: z.string(), change: json(BoardChangeSchema) },
  ...{ undoes: Seq.nullable(), ...By, runId: z.string().nullable(), at: z.string() },
})
export type ChangeRow = z.infer<typeof ChangeRowSchema>
