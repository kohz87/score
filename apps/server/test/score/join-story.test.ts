import { copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  addAgent,
  databaseFiles,
  newChat,
  openCallsOf,
  rowsOf,
  runsIn,
  say,
  start,
  stop,
  until,
  type Joined,
} from './join-helpers.ts'

// RT.R3-12: fake mode's team works by itself on every server of these tests. The orders that made two of them fail now and
// then, each waited for by what is in the database.

const open = (joined: Joined) =>
  rowsOf(joined, "SELECT run_id FROM model_calls WHERE outcome = 'started'").map((row) =>
    String(row['run_id']),
  )

test('R3-12h: after a crash every call that was open is ended, while the team already makes new ones', async () => {
  const joined = await start()
  await addAgent(joined)
  const mine = await say(joined, await newChat(joined), '[fake:slow] please')
  // Both at once, the team's and the person's.
  const cut = await until(() => {
    const now = open(joined)
    return now.includes(mine) && now.length > 1 && now
  })
  const saved = join(joined.home, '..', 'crashed.db')
  joined.server.db.sqlite.prepare('VACUUM INTO ?').run(saved)
  await stop(joined)
  for (const path of databaseFiles(joined.home)) rmSync(path)
  copyFileSync(saved, join(joined.home, 'score.db'))

  const before = runsIn(joined.home)
  const again = await start(joined.home)
  expect(before).toEqual(new Set([...before, ...cut]))
  const fresh = await until(() => open(again).find((id) => !before.has(id)))
  expect(fresh).not.toBe(mine)
  expect(openCallsOf(again, before)).toEqual([])
  for (const id of cut)
    expect(
      rowsOf(
        again,
        'SELECT outcome, error_code FROM model_calls WHERE run_id = ? ORDER BY n DESC LIMIT 1',
        id,
      ),
    ).toEqual([{ outcome: 'failed', error_code: 'interrupted' }])
})

test('R3-12i: the row the team’s own write leaves has no earlier text, only what was written, and tidying keeps it with its chat', async () => {
  const joined = await start()
  const [row] = await until(() => {
    const all = rowsOf(joined, 'SELECT run_id, path, before_copy, after_copy FROM run_texts')
    // What the run left is kept right after the write.
    return all.length > 0 && all[0]!['after_copy'] !== null && all
  })
  expect(row).toMatchObject({ path: 'src/pagination.ts', before_copy: null })
  await joined.server.app.code!.tidy()
  expect(rowsOf(joined, 'SELECT run_id, path, before_copy, after_copy FROM run_texts')).toEqual([row]) // prettier-ignore
})
