import {
  CallArgumentSchema,
  NamedThingSchema,
  ServerFieldSchema,
  type ApprovalList,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// The list on a card of a connector's tool, as it is now (RT.R3-31).

const ViewRow = z.object({
  asks: z.enum(['score', 'server']),
  server_label: z.string(),
  tool_name: z.string(),
  form: z.string().nullable(),
  open_places: z.string().nullable(),
  next_max: z.int().nullable(),
  asks_too: z.int(),
})
export const json = <T extends z.ZodType>(of: T) =>
  z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(of)
/** As they are kept in `approval_list_calls.names`. */
export const NamesRow = json(z.array(NamedThingSchema))
const CallRow = z.object({
  ...{ n: z.int(), names: NamesRow, args: json(z.array(CallArgumentSchema)), shown: z.string() },
  ...{ said: z.string().nullable(), listed: z.int(), ticked: z.int().nullable() },
  ...{ state: z.string(), note: z.string().nullable() },
})

/** As the card shows it; undefined for a card without one. */
export function listView(sqlite: DatabaseSync, approvalId: string): ApprovalList | undefined {
  const found = sqlite
    .prepare(
      `SELECT asks, server_label, tool_name, form, open_places, next_max,
         EXISTS (SELECT 1 FROM mcp_server_ways w WHERE w.server_id = l.server_id AND w.asks = 1) AS asks_too
       FROM approval_lists l WHERE approval_id = ?`,
    )
    .get(approvalId)
  if (found === undefined) return undefined
  const row = ViewRow.parse(found)
  const calls = z
    .array(CallRow)
    .parse(
      sqlite
        .prepare('SELECT * FROM approval_list_calls WHERE approval_id = ? ORDER BY n')
        .all(approvalId),
    )
  return {
    ...{ asks: row.asks, server: row.server_label, tool: row.tool_name, next: row.next_max },
    serverAsksToo: row.asks_too === 1,
    fields: row.form === null ? [] : z.array(ServerFieldSchema).parse(JSON.parse(row.form)),
    remember:
      row.open_places === null
        ? null
        : { open: z.array(z.string()).parse(JSON.parse(row.open_places)) },
    calls: calls.map((call) => ({
      ...{ n: call.n, names: call.names, args: call.args, shown: call.shown },
      ...{ said: call.said, note: call.note, listed: call.listed === 1 },
      ticked: call.ticked === null ? null : call.ticked === 1,
      state: call.state as ApprovalList['calls'][number]['state'],
    })),
  }
}
