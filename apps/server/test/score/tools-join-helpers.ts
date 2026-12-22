import type { Approval } from '@score/contract'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach } from 'vitest'
import { rows, runRow, type Row } from './engine-helpers.ts'
import { addAgent, newChat, shown, until, type Chat, type Joined } from './join-helpers.ts'

// A whole server in fake mode whose Score agent has a folder and so all of its tools (RT.R3-15).

const folders = new Set<string>()
afterEach(() => {
  // Fake mode's base is in the temporary folder, for every server that a test starts.
  for (const id of folders)
    rmSync(join(tmpdir(), 'score-workspaces', id), { recursive: true, force: true })
  folders.clear()
})
let count = 0
/** An agent that can run commands, and a chat with it. */
export async function addWorker(joined: Joined): Promise<{ id: string; chat: Chat }> {
  const id = `worker-${process.pid}-${(count += 1)}`
  folders.add(id)
  await addAgent(joined, id)
  await joined.api('POST', `/api/agents/${id}/profile/workspace`, {})
  return { id, chat: await newChat(joined, id) }
}
export const cards = ({ server: { db } }: Joined, runId: string): Row[] =>
  rows(db, 'SELECT * FROM approvals WHERE run_id = ? ORDER BY rowid', runId)
export const toolRows = ({ server: { db } }: Joined, runId: string): Row[] =>
  rows(db, 'SELECT * FROM score_tool_runs WHERE run_id = ? ORDER BY rowid', runId)
export const waitingCard = (joined: Joined, runId: string): Promise<Row> =>
  until(() => cards(joined, runId).find((card) => card['status'] === 'pending'))
export const decide = (joined: Joined, card: Row, choice: string) =>
  joined.request('POST', `/api/approvals/${String(card['id'])}/decision`, { choice })
/** Why its card says it ended, as every browser reads it. */
export async function closedReason(joined: Joined, runId: string): Promise<string | undefined> {
  const card = cards(joined, runId)[0]!
  const { closedReason: why } = await joined.api<Approval>(
    'GET',
    `/api/approvals/${String(card['id'])}`,
  )
  return why
}
export const status = ({ server: { db } }: Joined, runId: string) =>
  String(runRow(db, runId)['status'])
/** The reply without what the made-up model says before it calls a tool. */
export const said = (joined: Joined, runId: string) =>
  shown(joined, runId)
    .replace(/^I use a tool for that\.\s*/, '')
    .trim()
