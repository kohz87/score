import type { DatabaseSync } from 'node:sqlite'

// Which agents have the switch “Desktop” on, whoever runs them (decision 263), and the one way to turn all of them off.

const TABLES = ['coding_agents', 'agent_profiles'] as const

export const desktopUsers = (sqlite: DatabaseSync): string[] =>
  TABLES.flatMap((table) => sqlite.prepare(`SELECT id FROM ${table} WHERE desktop = 1`).all()).map(
    (row) => String(row['id']),
  )

/** What operates a desktop was removed: got again, no agent has one until a person turns it on (LD-21). Answers who had one. */
export function turnDesktopsOff(sqlite: DatabaseSync): string[] {
  const had = desktopUsers(sqlite)
  for (const table of TABLES) sqlite.exec(`UPDATE ${table} SET desktop = 0 WHERE desktop = 1`)
  return had
}
