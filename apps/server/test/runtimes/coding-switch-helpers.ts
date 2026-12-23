import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { JobSource, SwitchedCodingRuntime } from '@score/contract'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { readSwitch, writeSwitch } from '../../src/engines/switches.ts'
import { locatorForMode } from '../../src/runtimes/coding/cli.ts'
import { insertRow } from '../db-helpers.ts'
import { coding, db, roomId, workspace } from './coding-runtime-helpers.ts'
import type { Recorder } from './engines-off-helpers.ts'
import { insertCodingAgent } from '../../src/runtimes/coding/store.ts'

// RT.CC-1, RT.CC-2: Claude Code and Antigravity behind their switches, as a real server builds them.

export const switchedLocator = (record: Recorder) =>
  locatorForMode(
    'fake',
    { ...process.env, SCORE_CODING_FAKE_CLI: record.script },
    (runtime) => readSwitch(db.sqlite, runtime).on,
  )

/** What the route does, without its password. */
export function flip(
  change: { on?: boolean; atOnce?: number },
  runtime: SwitchedCodingRuntime = 'claude-code',
): void {
  db.tx((sqlite) => writeSwitch(sqlite, runtime, change))
  coding.switched(runtime)
}

/** Starts of a turn; the questions for a version, the help, the sign-in state and the limits are none. */
export const turnsOf = (record: Recorder, runtime: SwitchedCodingRuntime = 'claude-code') =>
  record
    .started()
    .filter(([of, first, prompt]) => of === runtime && first === '-p' && prompt !== '/usage')

export function addClaude(
  id: string,
  maySchedule = false,
  runtime: SwitchedCodingRuntime = 'claude-code',
): void {
  insertCodingAgent(db.sqlite, {
    ...{ id, name: id, role: '', runtime, workspace, permission: 'read-only' },
    ...{ model: null, style: { color: '#19C39A', shape: 'hexagon' } },
    createdAt: new Date().toISOString(),
  })
  db.sqlite
    .prepare('UPDATE coding_agents SET may_schedule = ? WHERE id = ?')
    .run(Number(maySchedule), id)
}

export type Began = 'person' | 'schedule' | 'trigger' | 'task' | 'app'
const SOURCE: JobSource = {
  ...{ app: 'Test', ref: 'one', title: null, link: null, triggerId: 'nobody', missing: [] },
}

/** An app whose opening started the message: what `noteRefresh` keeps. */
export function openedApp(sqlite: DatabaseSync, messageId: string, now: string): void {
  const id = `app-${messageId}`
  insertRow(sqlite, 'app_versions', {
    ...{ app_id: id, n: 1, sha256: '0'.repeat(64), by_kind: 'person', by_id: 'you' },
    ...{ made_at: now, state: 'accepted', html: '<p>x</p>' },
  })
  insertRow(sqlite, 'apps', {
    ...{ id, name: 'App', current_version: 1, refresh_run_id: messageId },
    ...{ created_at: now, updated_at: now },
  })
}

/** A turn handed to `agentId` in work that `began` this way, as the queue holds it. Answers its turn id. */
export function handedTurn(agentId: string, began: Began, text = 'go on'): string {
  return db.tx((sqlite) => {
    const now = new Date().toISOString()
    // One job of its own at a time, and only in such a room; the test's chat goes on by @mention.
    const route = sqlite.prepare('UPDATE rooms SET routing = ? WHERE id = ?')
    sqlite.prepare("UPDATE jobs SET state = 'done' WHERE is_default = 0").run()
    route.run('exchanges', roomId)
    const { job } = createJob(sqlite, roomId, 'Work', now)
    route.run('mentions', roomId)
    if (began === 'schedule' || began === 'task' || began === 'trigger')
      sqlite
        .prepare('UPDATE jobs SET source = ? WHERE id = ?')
        .run(JSON.stringify(began === 'trigger' ? SOURCE : { ...SOURCE, kind: began }), job.id)
    const messageId = randomUUID()
    storeMessage(
      sqlite,
      {
        ...{ id: messageId, roomId, author: { kind: 'you' }, to: ['lead'], createdAt: now },
        ...{ parts: [{ kind: 'text', text }], streaming: false, refs: [], jobId: job.id },
      },
      now,
    )
    if (began === 'app') openedApp(sqlite, messageId, now)
    reserveMessageRun(
      sqlite,
      {
        ...{ parentMessageId: messageId, roomId, agentId, chainId: messageId, hop: 1 },
        ...{ input: text, agents: [agentId], fromAgentId: 'lead' },
      },
      now,
    )
    return String(
      sqlite.prepare('SELECT turn_id FROM message_runs WHERE chain_id = ?').get(messageId)?.[
        'turn_id'
      ],
    )
  })
}
