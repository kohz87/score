import type { EngineChangePreview } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { shownBlockers } from '../../src/domain/engine-change/blockers.ts'
import { previewEngineChange } from '../../src/domain/engine-change/preview.ts'
import {
  compactingKey,
  compactingSessions,
  rewindingRooms,
} from '../../src/domain/room-rewinding.ts'
import { insertRow } from '../db-helpers.ts'
import { withChangeWorld, type ChangeWorld } from './engine-change-helpers.ts'
import { NOW } from './engines-helpers.ts'
import { engineTakesWork } from './own-work-helpers.ts'
import { scoreCan } from './score-can.ts'

// RT.R3-13: what stands in the way of a change, each alone; gone and new between the preview and the change.

let back: () => void
let tasksBack: () => void = () => undefined
beforeEach(() => void (back = scoreCan(true)))
afterEach(() => {
  back()
  tasksBack()
  tasksBack = () => undefined
  compactingSessions.clear()
  rewindingRooms.clear()
})

type Kind = EngineChangePreview['blockers'][number]['kind']
const CODER = 'builder'
const WRITER = 'reviewer'
const at = { created_at: NOW, updated_at: NOW }

function run(
  sqlite: DatabaseSync,
  id: string,
  agent: string,
  runtime: string,
  status = 'completed',
) {
  insertRow(sqlite, 'runs', {
    ...{ id, profile: agent, origin: 'score', status, started_at: NOW, updated_at: NOW, runtime },
  })
}
function orchestration(sqlite: DatabaseSync, over: Record<string, string>) {
  insertRow(sqlite, 'messages', {
    ...{
      id: 'brief',
      room_id: 'room-a',
      author_kind: 'you',
      streaming: 0,
      to: '[]',
      parts: '[]',
      refs: '[]',
    },
    ...at,
  })
  insertRow(sqlite, 'briefs', {
    ...{ id: 'brief', room_id: 'room-a', title: 'Notes', started_at: NOW, started_by: 'you' },
  })
  insertRow(sqlite, 'orchestrations', {
    ...{ id: 'orc', title: 'Release notes', goal: 'Write', planner: 'lead', lead_agent_id: 'lead' },
    ...{ lead_incarnation: 'one', allowed_agents: '[]', room_id: 'room-a', brief_id: 'brief' },
    ...{ gate_policy: 'none', max_steps: 5, max_lead_turns: 5, max_concurrent_steps: 1 },
    ...{ lead_turn_estimate_usd: 0, step_estimate_usd: 0, status: 'running' },
    ...{ acknowledgement: '{}', preflight: '{}', reserve_bytes: 0, ...at, ...over },
  })
}
function workflow(sqlite: DatabaseSync, agentId: string) {
  insertRow(sqlite, 'workflow_definitions', { id: 'wf-1', name: 'Release notes', ...at })
  insertRow(sqlite, 'workflow_versions', {
    ...{ workflow_id: 'wf-1', version: 1, hash: 'a'.repeat(64), bytes: 2, created_at: NOW },
    definition: JSON.stringify({ nodes: [{ id: 'write', kind: 'agent', agentId }] }),
  })
}

interface Case {
  name: string
  kind: Kind
  agent: string
  label: string
  put(world: ChangeWorld): unknown
  /** What ends it. */
  end: string | (() => void)
}
const CASES: Case[] = [
  {
    ...{ name: 'a queued turn', kind: 'run', agent: CODER, label: 'room-a' },
    put: (world) => world.ask('room-a', CODER),
    end: "UPDATE message_runs SET state = 'failed'",
  },
  {
    ...{ name: 'a run that works', kind: 'run', agent: WRITER, label: 'Work outside a chat' },
    put: ({ db }) => run(db.sqlite, 'r', WRITER, 'score', 'running'),
    end: "UPDATE runs SET status = 'completed'",
  },
  {
    ...{ name: 'an open card', kind: 'run', agent: WRITER, label: 'Work outside a chat' },
    put: ({ db }) =>
      insertRow(db.sqlite, 'approvals', {
        ...{ id: 'a', origin: 'gateway', stage: 'human', target_kind: 'none', profile: WRITER },
        ...{ session_key: 's', surface: 'x', command: 'ls', description: '', pattern_keys: '[]' },
        ...{ choices: '["once","deny"]', phase: 'human_pending', status: 'pending', ...at },
      }),
    end: "UPDATE approvals SET phase = 'withdrawn', status = 'withdrawn'",
  },
  {
    ...{ name: 'an open question', kind: 'run', agent: WRITER, label: 'room-a' },
    put: ({ db }) =>
      insertRow(db.sqlite, 'agent_questions', {
        ...{ id: 'q', profile: WRITER, run_id: 'r', prompt_id: 'p', room_id: 'room-a' },
        ...{ question: 'Which one?', ...at },
      }),
    end: "UPDATE agent_questions SET status = 'withdrawn'",
  },
  {
    ...{ name: 'a sandbox not known to be gone', kind: 'run', agent: WRITER },
    label: 'Work outside a chat',
    put({ db }) {
      run(db.sqlite, 'r', WRITER, 'score')
      insertRow(db.sqlite, 'score_sandboxes', {
        ...{ id: 's', run_id: 'r', agent_id: WRITER, kind: 'docker', container_id: 'c' },
        created_at: NOW,
      })
    },
    end: `UPDATE score_sandboxes SET gone_at = '${NOW}'`,
  },
  {
    ...{ name: 'a program not known to be gone', kind: 'run', agent: CODER },
    label: 'A run that is still being stopped',
    put({ db }) {
      run(db.sqlite, 'r', CODER, 'codex')
      insertRow(db.sqlite, 'coding_processes', {
        ...{ run_id: 'r', pid: 1, pgid: 1, created_at: NOW, unresolved: 1 },
      })
    },
    end: 'UPDATE coding_processes SET unresolved = 0',
  },
  {
    ...{ name: 'a launch that is not settled', kind: 'run', agent: CODER },
    label: 'A run that is still being stopped',
    put: ({ db }) =>
      insertRow(db.sqlite, 'coding_launches', {
        ...{ launch_id: 'l', run_id: 'r', turn_id: 't', generation: 1, phase: 'started' },
        ...{ journal_n: 1, updated_at: NOW, agent_id: CODER },
      }),
    end: "UPDATE coding_launches SET phase = 'settled'",
  },
  {
    ...{ name: 'a chat being compacted', kind: 'run', agent: CODER, label: 'room-a' },
    put: () => compactingSessions.add(compactingKey('room-a', CODER)),
    end: () => compactingSessions.clear(),
  },
  {
    ...{ name: 'a chat being rewound', kind: 'run', agent: CODER, label: 'room-a' },
    async put({ ask, db }) {
      await ask('room-a', CODER)
      db.sqlite.exec("UPDATE message_runs SET state = 'failed'")
      rewindingRooms.add('room-a')
    },
    end: () => rewindingRooms.clear(),
  },
  {
    ...{ name: 'a room it leads', kind: 'lead', agent: WRITER, label: 'room-a' },
    put: ({ db }) =>
      db.sqlite.prepare("UPDATE rooms SET lead_agent_id = ? WHERE id = 'room-a'").run(WRITER),
    end: "UPDATE rooms SET lead_agent_id = NULL WHERE id = 'room-a'",
  },
  {
    ...{ name: 'a job it leads', kind: 'lead', agent: WRITER, label: 'Release notes' },
    put: ({ db }) => orchestration(db.sqlite, { lead_agent_id: WRITER }),
    end: "UPDATE orchestrations SET status = 'succeeded'",
  },
  {
    ...{ name: 'a room, for an engine without rooms', kind: 'room', agent: CODER, label: 'room-a' },
    put: () => scoreCan({ rooms: false }),
    end: "UPDATE rooms SET members = '[]' WHERE id = 'room-a'",
  },
  {
    ...{ name: 'a saved workflow, for an engine that takes no steps', kind: 'workflow' },
    ...{ agent: CODER, label: 'Release notes' },
    put({ db }) {
      scoreCan({ worker: false })
      workflow(db.sqlite, CODER)
    },
    end: `UPDATE workflow_definitions SET archived_at = '${NOW}'`,
  },
  {
    ...{ name: 'an approved policy', kind: 'workflow', agent: CODER, label: 'Release notes' },
    put({ db }) {
      orchestration(db.sqlite, {})
      insertRow(db.sqlite, 'orc_worker_policies', {
        ...{ orchestration_id: 'orc', agent_id: CODER, policy_id: 'p', policy: '{}', reach: '' },
        ...{ reach_beyond_workspace: 0, ...at },
      })
    },
    end: "UPDATE orchestrations SET status = 'stopped'",
  },
  {
    ...{ name: 'a job that may give it steps', kind: 'workflow', agent: CODER },
    label: 'Release notes',
    put: ({ db }) => orchestration(db.sqlite, { allowed_agents: JSON.stringify([CODER]) }),
    end: "UPDATE orchestrations SET status = 'stopped'",
  },
  {
    // Since RT.R5-7 Score's own engine has schedules, so this stands only in the way to Codex.
    ...{ name: 'a schedule', kind: 'schedule', agent: WRITER, label: 'Release notes' },
    put({ db }) {
      workflow(db.sqlite, WRITER)
      insertRow(db.sqlite, 'recipe_schedules', {
        ...{ workflow_id: 'wf-1', schedule: '0 9 * * *', timezone: 'UTC', room_id: 'room-a' },
        ...{ enabled: 1, anchor_at: NOW, set_at: NOW },
        agent_map: JSON.stringify([{ agentId: WRITER, incarnation: 'one' }]),
      })
    },
    end: 'UPDATE recipe_schedules SET enabled = 0',
  },
  {
    ...{ name: 'a question in its own chat', kind: 'run', agent: WRITER, label: 'direct' },
    put: ({ db }) =>
      insertRow(db.sqlite, 'agent_questions', {
        ...{ id: 'q', profile: WRITER, run_id: 'r', prompt_id: 'p', room_id: 'direct' },
        ...{ question: 'Which one?', ...at },
      }),
    end: "UPDATE agent_questions SET status = 'withdrawn'",
  },
  ...[1, 0].map((enabled): Case => ({
    ...{ name: `a repeating job, enabled ${enabled}`, kind: 'schedule', agent: WRITER },
    label: 'Morning notes',
    put: ({ db }) =>
      insertRow(db.sqlite, 'score_repeating', {
        ...{ id: 'rj_1', agent_id: WRITER, title: 'Morning notes', prompt: 'Write', enabled },
        ...{ schedule: '0 9 * * *', timezone: 'UTC', anchor_at: NOW, next_run_at: NOW, ...at },
      }),
    end: `UPDATE score_repeating SET enabled = 0, removed_at = '${NOW}'`,
  })),
  {
    // Since RT.U5-6 every engine takes tasks, so this stands in the way only to one that can't.
    ...{ name: 'an open task, for an engine without tasks', kind: 'task', agent: WRITER },
    label: 'Write the notes',
    put({ db }) {
      tasksBack = engineTakesWork('codex', false)
      insertRow(db.sqlite, 'score_tasks', {
        ...{ id: 'st_1', n: 1, title: 'Write the notes', status: 'todo', assignee: WRITER },
        ...{ created_by: 'you', origin: 'person', ...at },
      })
    },
    end: `UPDATE score_tasks SET status = 'done', completed_at = '${NOW}'`,
  },
]
const ROOMS = "rooms WHERE kind != 'direct' AND id = ?"
const NAMED = {
  room: ROOMS,
  direct: "rooms WHERE kind = 'direct' AND id = ?",
  run: 'orchestrations WHERE id = ?',
  workflow: 'workflow_definitions WHERE id = ?',
  schedule:
    '(SELECT workflow_id AS id FROM recipe_schedules UNION ALL SELECT id FROM score_repeating) WHERE id = ?',
  task: 'score_tasks WHERE id = ?',
}
const to = (agent: string) => (agent === CODER ? 'score' : 'codex')

test.each(CASES)('$name stands in the way until it is gone', async (each) => {
  await withChangeWorld({ coders: [CODER], writers: [WRITER] }, async (world) => {
    const { sqlite } = world.db
    const seen = () => previewEngineChange(sqlite, each.agent, to(each.agent)).blockers
    world.room('room-a', [CODER, WRITER])
    world.room('direct', [each.agent], 'direct')
    // A clear preview promises nothing: it is new when the change comes.
    expect(seen()).toEqual([])
    await each.put(world)
    const [one] = seen()
    expect(seen()).toEqual([one])
    expect(one).toMatchObject({ kind: each.kind, label: each.label })
    // The link leads to what the id names, or there is none.
    const table = one!.target === null ? null : NAMED[one!.target]
    if (table === null) expect(['r', 'a', 's', 'l']).toContain(one!.id)
    else expect(sqlite.prepare(`SELECT 1 FROM ${table}`).get(one!.id)).toBeDefined()
    expect(() => world.change(each.agent, to(each.agent))).toThrow(
      each.kind === 'run' ? 'is working' : 'still has work that the new engine can’t do',
    )
    expect(world.port.engines.engineOf(each.agent)).not.toBe(to(each.agent))
    // And one that was shown is no reason any more once it is gone.
    if (typeof each.end === 'string') sqlite.exec(each.end)
    else each.end()
    world.change(each.agent, to(each.agent))
    expect(world.port.engines.engineOf(each.agent)).toBe(to(each.agent))
  })
})

test('a step that is not finished is running work, and one that is unknown keeps an ended job in the way', async () => {
  await withChangeWorld({ coders: [CODER], writers: [] }, async (world) => {
    const { sqlite } = world.db
    world.room('room-a', [CODER])
    orchestration(sqlite, { allowed_agents: JSON.stringify([CODER]) })
    insertRow(sqlite, 'orc_attempts', {
      ...{ id: 'at', orchestration_id: 'orc', kind: 'step', step_id: 's', n: 1, agent_id: CODER },
      ...{ agent_incarnation: 'one', session_id: 's', turn_id: 't', message_id: 'm', input: '' },
      ...{ state: 'running', ...at },
    })
    const kinds = () => previewEngineChange(sqlite, CODER, 'score').blockers.map((b) => b.kind)
    expect(kinds()).toEqual(['run', 'workflow'])
    sqlite.exec("UPDATE orchestrations SET status = 'stopped'")
    sqlite.exec("UPDATE orc_attempts SET state = 'unknown'")
    expect(kinds()).toEqual(['run'])
    sqlite.exec(`UPDATE orc_attempts SET state = 'abandoned', abandoned_at = '${NOW}'`)
    expect(kinds()).toEqual([])
  })
})

test('at most 50 are shown, and how many more there are', () => {
  const some = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...{ kind: 'room' as const, id: `${i}`, label: `${i}`, target: 'room' as const },
    }))
  expect(shownBlockers(some(50))).toEqual(some(50))
  expect(shownBlockers(some(62))).toEqual([
    ...some(50),
    { kind: 'room', id: 'more', label: 'and 12 more', target: null },
  ])
})
