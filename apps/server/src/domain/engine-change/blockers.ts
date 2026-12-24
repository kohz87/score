import {
  ENGINE_CAPABILITIES,
  type EngineCapabilities,
  type EngineChangePreview,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { unprovenRuns } from '../../runtimes/coding/engine-change.ts'
import { attemptsOf, OrchRowSchema } from '../orchestration/store.ts'
import { ownershipOf } from '../orchestration/views.ts'
import { compactingSessions, rewindingRooms } from '../room-rewinding.ts'

// What stands in the way of a change (RT-runtime.md 2.3). Every column of the database that can name an agent is sorted in
// test/engines/engine-change-references.test.ts; one that is "checked" there is asked about here.

export type Blocker = EngineChangePreview['blockers'][number]
/** `none`: the agent leaves the team, so nothing can go on doing its work. */
type Target = EngineChangePreview['to'] | 'none'
type Can = Pick<EngineCapabilities, 'rooms' | 'lead' | 'worker' | 'schedules' | 'tasks'>
const NOTHING: Can = { rooms: false, lead: false, worker: false, schedules: false, tasks: false }
const capabilitiesAt = (to: Target): Can => (to === 'none' ? NOTHING : ENGINE_CAPABILITIES[to])
const SHOWN = 50

const named = (
  kind: Blocker['kind'],
  target: Blocker['target'],
  sqlite: DatabaseSync,
  sql: string,
  ...args: string[]
): Blocker[] =>
  (sqlite.prepare(sql).all(...args) as { id: string; label: string | null }[]).map((row) => ({
    kind,
    id: row.id,
    label: row.label ?? 'A chat that is gone',
    target,
  }))

/** Everything that isn't finished, by the name of the chat it is in. */
function unfinished(sqlite: DatabaseSync, agentId: string): Blocker[] {
  const work = named(
    'run',
    'room',
    sqlite,
    `SELECT COALESCE(room_id, id) AS id, COALESCE((SELECT name FROM rooms WHERE id = room_id), 'Work outside a chat') AS label
     FROM (
       SELECT room_id, turn_id AS id FROM message_runs WHERE agent_id = ?1 AND state IN ('pending', 'active')
       UNION ALL
       SELECT (SELECT room_id FROM message_runs WHERE run_id = r.id), r.id FROM runs r
         WHERE r.profile = ?1 AND r.status IN ('queued', 'running', 'waiting_for_approval')
       UNION ALL
       SELECT (SELECT room_id FROM message_runs WHERE run_id = a.run_id), a.id FROM approvals a
         WHERE a.profile = ?1 AND a.phase IN ('guardian_evaluating', 'human_pending')
       UNION ALL
       SELECT COALESCE(q.room_id, (SELECT room_id FROM jobs WHERE id = q.job_id)), q.id FROM agent_questions q
         WHERE q.profile = ?1 AND (q.status = 'pending' OR q.delivery = 'delivering')
       UNION ALL
       SELECT (SELECT room_id FROM message_runs WHERE run_id = s.run_id), s.id FROM score_sandboxes s
         WHERE s.agent_id = ?1 AND s.gone_at IS NULL
     ) GROUP BY 1 ORDER BY 1`,
    agentId,
  ).map((one): Blocker => {
    const room = sqlite.prepare('SELECT kind FROM rooms WHERE id = ?').get(one.id)
    return { ...one, target: !room ? null : room['kind'] === 'direct' ? 'direct' : 'room' }
  })
  for (const runId of unprovenRuns(sqlite, agentId))
    work.push({
      kind: 'run',
      id: runId,
      label: 'A run that is still being stopped',
      target: null,
    })
  const held = [
    ...[...compactingSessions]
      .filter((key) => key.endsWith(`\0${agentId}`))
      .map((key) => key.slice(0, key.indexOf('\0'))),
    ...[...rewindingRooms].filter(
      (roomId) =>
        sqlite
          .prepare('SELECT 1 FROM message_runs WHERE room_id = ? AND agent_id = ? LIMIT 1')
          .get(roomId, agentId) !== undefined,
    ),
  ]
  for (const roomId of held)
    work.push(
      ...named('run', 'room', sqlite, 'SELECT id, name AS label FROM rooms WHERE id = ?', roomId),
    )
  return work
}

/** The runs with steps it is part of, until nothing of them can still be going on. */
function inOrchestrations(sqlite: DatabaseSync, agentId: string, to: Target): Blocker[] {
  const blockers: Blocker[] = []
  const rows = sqlite
    .prepare(
      `SELECT * FROM orchestrations o WHERE lead_agent_id = ?1 OR advisor_agent_id = ?1
         OR EXISTS (SELECT 1 FROM json_each(o.allowed_agents) WHERE value = ?1)
         OR EXISTS (SELECT 1 FROM orc_agent_map WHERE orchestration_id = o.id AND agent_id = ?1)
         OR EXISTS (SELECT 1 FROM orc_worker_policies WHERE orchestration_id = o.id AND agent_id = ?1)
         OR EXISTS (SELECT 1 FROM orc_steps WHERE orchestration_id = o.id AND agent_id = ?1)
         OR EXISTS (SELECT 1 FROM orc_attempts WHERE orchestration_id = o.id AND agent_id = ?1)
       ORDER BY created_at, id`,
    )
    .all(agentId)
  for (const value of rows) {
    const row = OrchRowSchema.parse(value)
    const attempts = attemptsOf(sqlite, row.id)
    const state = ownershipOf(row, attempts)
    if (state === 'released') continue
    const own = { id: row.id, label: row.title, target: 'run' as const }
    const working =
      attempts.some(
        (attempt) =>
          attempt.agent_id === agentId &&
          (attempt.state === 'unknown'
            ? attempt.abandoned_at === null
            : ['created', 'send_started', 'running'].includes(attempt.state)),
      ) ||
      (state === 'owned' &&
        sqlite
          .prepare(
            `SELECT 1 FROM orc_steps WHERE orchestration_id = ? AND agent_id = ? AND retired = 0
               AND status IN ('pending_gate', 'queued', 'admitted', 'unknown', 'blocked')`,
          )
          .get(row.id, agentId) !== undefined)
    if (working) blockers.push({ kind: 'run', ...own })
    if (state !== 'owned') continue
    // Leading goes on with the next turn, on whatever engine the agent has then.
    if (row.lead_agent_id === agentId) {
      if (!capabilitiesAt(to).lead) blockers.push({ kind: 'lead', ...own })
    }
    // What the person approved for the job names the agent as it was: its folder, its access, its program.
    else blockers.push({ kind: 'workflow', ...own })
  }
  return blockers
}

export function blockersOf(sqlite: DatabaseSync, agentId: string, to: Target): Blocker[] {
  const can = capabilitiesAt(to)
  const all = [...unfinished(sqlite, agentId), ...inOrchestrations(sqlite, agentId, to)]
  // Its Direct chat is its own: there it leads nobody.
  if (!can.lead)
    all.push(
      ...named(
        'lead',
        'room',
        sqlite,
        "SELECT id, name AS label FROM rooms WHERE lead_agent_id = ? AND kind != 'direct' ORDER BY name",
        agentId,
      ),
    )
  // The room everyone is in follows the team by itself (team-room.ts).
  if (!can.rooms)
    all.push(
      ...named(
        'room',
        'room',
        sqlite,
        `SELECT id, name AS label FROM rooms r WHERE kind != 'direct' AND team_everyone = 0
           AND EXISTS (SELECT 1 FROM json_each(r.members) WHERE value = ?) ORDER BY name`,
        agentId,
      ),
    )
  if (!can.worker)
    all.push(
      ...named(
        'workflow',
        'workflow',
        sqlite,
        `SELECT d.id, d.name AS label FROM workflow_definitions d JOIN workflow_versions v ON v.workflow_id = d.id
         WHERE d.archived_at IS NULL
           AND v.version = (SELECT MAX(version) FROM workflow_versions WHERE workflow_id = d.id)
           AND EXISTS (SELECT 1 FROM json_each(v.definition, '$.nodes') n WHERE json_extract(n.value, '$.agentId') = ?)
         ORDER BY d.name`,
        agentId,
      ),
    )
  // One that is off asks for its agents again before it is turned on. A trigger that names a team is asked about above, through its lead.
  if (!can.schedules)
    all.push(
      ...named(
        'schedule',
        'schedule',
        sqlite,
        `SELECT s.workflow_id AS id, COALESCE((SELECT name FROM workflow_definitions WHERE id = s.workflow_id),
             'A removed workflow') AS label
         FROM recipe_schedules s WHERE s.enabled = 1
           AND EXISTS (SELECT 1 FROM json_each(s.agent_map) m WHERE json_extract(m.value, '$.agentId') = ?)
         ORDER BY 2`,
        agentId,
      ),
      // Turned off counts too: anybody could turn it on again, for an agent that can't do it.
      ...named(
        'schedule',
        'schedule',
        sqlite,
        'SELECT id, title AS label FROM score_repeating WHERE agent_id = ? AND removed_at IS NULL ORDER BY title, id',
        agentId,
      ),
    )
  if (!can.tasks)
    all.push(
      ...named(
        'task',
        'task',
        sqlite,
        `SELECT id, title AS label FROM score_tasks
         WHERE assignee = ? AND status NOT IN ('done', 'archived') ORDER BY n`,
        agentId,
      ),
    )
  const seen = new Set<string>()
  return all.filter(({ kind, id }) => {
    const key = `${kind}\0${id}`
    return !seen.has(key) && seen.add(key) !== undefined
  })
}

/** What a person is shown: the first of them, and how many more there are. */
export function shownBlockers(blockers: readonly Blocker[]): Blocker[] {
  const next = blockers[SHOWN]
  return next === undefined
    ? [...blockers]
    : [
        ...blockers.slice(0, SHOWN),
        { kind: next.kind, id: 'more', label: `and ${blockers.length - SHOWN} more`, target: null },
      ]
}
