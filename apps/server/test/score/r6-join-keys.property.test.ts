import fc from 'fast-check'
import { expect, test } from 'vitest'
import { shapedKey } from '../helpers/made-up-keys.ts'
import { holds } from '../model-providers/model-providers-helpers.ts'
import { rows } from './engine-helpers.ts'
import { MODEL, start, stop } from './join-helpers.ts'
import {
  browse,
  clickAt,
  FORM,
  handBack,
  input,
  screened,
  take,
  through,
  typed,
  withPassword,
} from './r6-helpers.ts'
import { said } from './tools-join-helpers.ts'

// 13 #15 for a desk (RT.R6-8): a key that comes on a page, here typed by a person who took over, goes no further.

test('a key on a page is in no card, result, reply, picture’s row, list of hosts or log line', async () => {
  await fc.assert(
    fc.asyncProperty(
      shapedKey.filter((key) => !/[;\]=\s]/.test(key)),
      async (key) => {
        const joined = await start()
        const chat = await screened(joined)
        const price = { model: MODEL, inputUsd: 1, outputUsd: 1, cacheReadUsd: null, cacheWriteUsd: null } // prettier-ignore
        await joined.api('PUT', '/api/model-providers/writer-models/prices', {
          ...price,
          pictures: true,
        })
        await withPassword(joined)
        const own = '/api/agents/writer/bot-screen'
        await through(joined, await browse(joined, chat, `open ${FORM}; read`))
        const taken = await take(joined, own)
        await input(joined, own, taken, [...clickAt(110, 105), ...typed(key)])
        await handBack(joined, own, taken)
        const run = await browse(joined, chat, 'read; look; click Send')
        await through(joined, run)
        // The page did show it.
        const read = JSON.stringify(rows(joined.server.db, 'SELECT * FROM score_entries'))
        expect(read).toContain('“Message” = “[redacted]”')

        const { db } = joined.server
        const tables = rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => String(name)) // prettier-ignore
        const places: [string, string][] = [
          ['reply', said(joined, run)],
          ['log', joined.log.join('\n')],
          ...tables
            .filter((name) => !name.startsWith('sqlite_'))
            .map((name): [string, string] => [
              name,
              JSON.stringify(rows(db, `SELECT * FROM "${name}"`)),
            ]),
        ]
        for (const [where, text] of places)
          expect([where, holds(text, key)]).toEqual([where, false])
        await stop(joined)
      },
    ),
    { numRuns: 4 },
  )
}, 60_000)
