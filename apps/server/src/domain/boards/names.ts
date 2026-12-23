import type { DatabaseSync } from 'node:sqlite'
import type { BoardAuthor } from '@score/contract'
import { z } from 'zod'
import type { Who } from './apply.ts'

const NameRow = z.object({ name: z.string().min(1) })

/** Names authors as the team shows them now, each looked up once. A removed agent keeps its name. */
export function nameOf(sqlite: DatabaseSync): (who: Who) => BoardAuthor {
  const known = new Map<string, string>()
  return ({ kind, id }) => {
    if (kind === 'person') return { kind, id, name: 'You' }
    let name = known.get(id)
    if (name === undefined) {
      name = NameRow.parse(
        sqlite
          .prepare(
            `SELECT coalesce((SELECT nullif(display_name, '') FROM agent_lifecycle WHERE agent_id = ?1),
                             (SELECT nullif(name, '') FROM agent_profiles WHERE id = ?1),
                             (SELECT nullif(name, '') FROM coding_agents WHERE id = ?1),
                             (SELECT nullif(json_extract(detail, '$.name'), '') FROM agents_proj WHERE id = ?1), ?1) AS name`,
          )
          .get(id),
      ).name
      known.set(id, name)
    }
    return { kind, id, name }
  }
}
