import type { DatabaseSync } from 'node:sqlite'

// “I want to check the result”, for the tasks the person makes and says nothing about it (RT.U5-6). Off until they turn it on.

const KEY = 'tasksCheckResult'

export const checksByDefault = (sqlite: DatabaseSync): boolean =>
  sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(KEY)?.['value'] === '1'

export const setChecksByDefault = (sqlite: DatabaseSync, on: boolean): void =>
  void sqlite
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    .run(KEY, on ? '1' : '0')
