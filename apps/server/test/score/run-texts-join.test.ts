import { CodeRunChangesSchema } from '@score/contract'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { rowsOf, say, settled, start } from './join-helpers.ts'
import { addWorker, said } from './tools-join-helpers.ts'

// RT.U4-12 on the whole server in fake mode: the file tools of a real run keep what was there, the card of its message puts it
// back, and it goes with the chat.

test('U4-12a, U4-12f: a run writes over a file and makes one; undo, bring back, and the copies go with the chat', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const folder = join(realpathSync(tmpdir()), 'score-workspaces', id)
  mkdirSync(folder, { recursive: true })
  const read = (name: string) =>
    existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null
  writeFileSync(join(folder, 'notes.md'), 'Mine.\r\n')
  const run = await say(joined, chat, 'Write it [fake:write notes.md made.md]')
  await settled(joined, run)
  expect(said(joined, run)).toContain('I wrote notes.md and made.md.')
  const written = '# Final\n\nWritten by an agent.\n'
  expect([read('notes.md'), read('made.md')]).toEqual([written, written])

  const [row] = rowsOf(joined, 'SELECT message_id FROM message_runs WHERE run_id = ?', run)
  const url = `/api/code/messages/${String(row!['message_id'])}/changes`
  const card = async () => CodeRunChangesSchema.parse(await joined.api('GET', url))
  expect(await card()).toMatchObject({ state: 'stands', count: 2, reason: null })
  await joined.api('POST', url, { to: 'undone' })
  expect([read('notes.md'), read('made.md')]).toEqual(['Mine.\r\n', null])
  expect(await card()).toMatchObject({ state: 'undone' })
  await joined.api('POST', url, { to: 'stands' })
  expect([read('notes.md'), read('made.md')]).toEqual([written, written])

  const base = join(joined.home, 'code/before')
  // The sample's own team has written in another folder.
  const own = folderKey(folder)
  const copies = () => readdirSync(join(base, own))
  expect(copies()).toHaveLength(3)
  const { app, db } = joined.server
  const [{ job_id: job }] = rowsOf(joined, 'SELECT job_id FROM messages WHERE id = ?', String(row!['message_id'])) as [Record<string, string>] // prettier-ignore
  await joined.api('DELETE', `/api/jobs/${job}`)
  // For a while a person can take that back.
  await app.code!.tidy()
  expect(copies()).toHaveLength(3)
  db.sqlite.exec(
    "UPDATE messages SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE deleted_at IS NOT NULL",
  )
  await app.code!.tidy()
  expect(copies()).toEqual([])
  expect(rowsOf(joined, 'SELECT 1 FROM run_texts WHERE run_id = ?', run)).toEqual([])
  expect(read('notes.md')).toBe(written)
})
