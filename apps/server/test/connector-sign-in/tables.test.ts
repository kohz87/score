import { expect, test } from 'vitest'
import { database } from '../prices/prices-helpers.ts'

// Migration 0144: what no code can get wrong, tried with plain SQL.

const AT = '2026-12-24T08:00:00.000Z'
function filled() {
  const { sqlite } = database()
  sqlite.exec(`
    INSERT INTO mcp_servers (id, label, url, origin, is_local, auth, created_at, updated_at)
      VALUES ('a', 'A', 'https://a.example/mcp', 'https://a.example', 0, 'none', '${AT}', '${AT}');
    INSERT INTO connector_sign_ins (id, kind, state, issuer, token_endpoint, client_id, refresh_sealed, updated_at)
      VALUES ('a', 'service', 'signed_in', 'https://a.example', 'https://a.example/token', 'c', 'sealed', '${AT}');
    INSERT INTO connector_sign_in_servers (server_id, sign_in_id, granted, access_sealed) VALUES ('a', 'a', 1, 'sealed')`)
  const count = (table: string) => sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()!['n']
  const access = () =>
    sqlite.prepare('SELECT access_sealed AS a FROM connector_sign_in_servers').get()?.['a']
  return { sqlite, count, access }
}

test.each([
  ["url = 'https://a.example/other'"],
  ["auth = 'bearer', secret_sealed = 'sealed'"],
  [`removed_at = '${AT}'`],
])('%s: no sign-in and no token is left', (change) => {
  const { sqlite, count } = filled()
  sqlite.exec(`UPDATE mcp_servers SET ${change} WHERE id = 'a'`)
  expect([count('connector_sign_ins'), count('connector_sign_in_servers')]).toEqual([0, 0])
})

test('another name leaves it, and the end of a sign-in takes the access token along', () => {
  const { sqlite, access } = filled()
  sqlite.exec("UPDATE mcp_servers SET label = 'B' WHERE id = 'a'")
  expect(access()).toBe('sealed')
  sqlite.exec(
    `UPDATE connector_sign_ins SET state = 'again', refresh_sealed = NULL, again_at = '${AT}'`,
  )
  expect(access()).toBeNull()
  expect(() => sqlite.exec("UPDATE connector_sign_in_servers SET access_sealed = 'x'")).toThrow(
    /CHECK/,
  )
})

test('a refresh token stays with no other state than signed in', () => {
  const { sqlite } = filled()
  expect(() => sqlite.exec("UPDATE connector_sign_ins SET state = 'needed'")).toThrow(/CHECK/)
})
