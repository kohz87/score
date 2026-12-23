import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'

// Which address a person has said yes to, for the word "new" on a card (RT.U4-5). A yes to a pull is none to a push (RT.U4-11):
// reading from a place gives nothing away, and an agent can write any address into the folder. `code_remotes` holds the last yes
// of either kind, and `meta` the last one to a push.

export const pushedKey = (folder: string) => `code.pushed.${folder}`

export function isNewAddress(
  db: ScoreDb,
  way: 'push' | 'pull',
  folder: string,
  address: string,
): boolean {
  return db.read((sqlite) => {
    const known =
      way === 'pull'
        ? sqlite
            .prepare('SELECT 1 FROM code_remotes WHERE folder = ? AND address = ?')
            .get(folder, address) !== undefined
        : pushedTo(sqlite, folder) === address
    return !known
  })
}

function pushedTo(sqlite: DatabaseSync, folder: string): unknown {
  const kept = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(pushedKey(folder))
  if (kept) return kept['value']
  // From before the two were told apart. Without such an ask nobody can tell, and it counts as a pull.
  return sqlite
    .prepare(
      `SELECT json_extract(card, '$.address') AS address FROM code_asks
       WHERE folder = ? AND kind = 'push' AND state = 'used' ORDER BY decided_at DESC LIMIT 1`,
    )
    .get(folder)?.['address']
}

/** With the person's yes, in the transaction that uses it up. */
export function confirmAddress(
  sqlite: DatabaseSync,
  yes: { kind: 'push' | 'pull'; folder: string; address: string; at: string },
): void {
  const { kind, folder, address, at } = yes
  sqlite
    .prepare(
      `INSERT INTO code_remotes (folder, address, confirmed_at) VALUES (?, ?, ?)
       ON CONFLICT (folder) DO UPDATE SET address = excluded.address, confirmed_at = excluded.confirmed_at`,
    )
    .run(folder, address, at)
  if (kind === 'push')
    sqlite
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(pushedKey(folder), address)
}

export function forgetAddresses(sqlite: DatabaseSync, folder: string): void {
  sqlite.prepare('DELETE FROM code_remotes WHERE folder = ?').run(folder)
  sqlite.prepare('DELETE FROM meta WHERE key = ?').run(pushedKey(folder))
}
