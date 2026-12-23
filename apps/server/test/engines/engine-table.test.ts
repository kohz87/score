import {
  ChangeableEngineSchema,
  CodingRuntimeSchema,
  OfferedCodingRuntimeSchema,
  SwitchedCodingRuntimeSchema,
} from '@score/contract'
import { beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { engineOf, isIdTaken, isRemovedAgent, runtimeOfAgent } from '../../src/engines/engine-of.ts'
import { isSwitched, writeSwitch } from '../../src/engines/switches.ts'
import { insertRow } from '../db-helpers.ts'
import { migrated, NOW, storeAgent, storeProfile } from './engines-helpers.ts'

// R7-1c: the engine of every combination of stored rows, against a table written by hand.

const ID = 'lead'
const profiles = [
  'none',
  // The database takes no profile of another one (`agent_profiles.engine`).
  ...ChangeableEngineSchema.options.flatMap((engine) => [`live ${engine}`, `removed ${engine}`]),
]
const codings = [
  'none',
  ...CodingRuntimeSchema.options.flatMap((name) => [`live ${name}`, `removed ${name}`]),
]
const LIFECYCLES = ['none', 'made', 'removed', 'renamed'] as const
const PROJECTIONS = ['none', 'hermes', 'codex', 'score'] as const
const BOTH = [false, true]

/**
 * Who has the id. `hermes`: a sign that a Hermes agent holds it now. `moved away`: such a sign, but the agent was moved from
 * Hermes and then removed. `*`: whatever. `<runtime>` stands for the coding row's own.
 */
type Holder = 'hermes' | 'moved away' | 'nobody'
const TABLE: [profile: string, coding: string, holder: Holder | '*', answer: string][] = [
  ['live score', '*', '*', 'score'],
  ['live codex', '*', '*', 'codex'],
  ['live hermes', '*', '*', 'hermes'],
  ['not live', 'live', '*', '<runtime>'],
  ['not live', 'removed', 'hermes', 'hermes'],
  ['not live', 'removed', 'moved away', '<runtime>'],
  ['not live', 'removed', 'nobody', '<runtime>'],
  ['none', 'none', '*', 'hermes'],
  ['removed score', 'none', 'hermes', 'hermes'],
  ['removed score', 'none', 'moved away', 'score'],
  ['removed score', 'none', 'nobody', 'score'],
  ['removed codex', 'none', 'hermes', 'hermes'],
  ['removed codex', 'none', 'moved away', 'codex'],
  ['removed codex', 'none', 'nobody', 'codex'],
  ['removed hermes', 'none', '*', 'hermes'],
]
const matches = (rule: string, value: string) =>
  rule === '*' ||
  rule === value ||
  (rule === 'not live' && !value.startsWith('live')) ||
  (['live', 'removed'].includes(rule) && value.startsWith(`${rule} `))

let db: ScoreDb
beforeEach(() => {
  db = migrated()
})

function store(
  profile: string,
  coding: string,
  lifecycle: (typeof LIFECYCLES)[number],
  projection: (typeof PROJECTIONS)[number],
  left: boolean,
  openMove: boolean,
) {
  const { sqlite } = db
  const [state, name] = profile.split(' ')
  if (name) storeProfile(db, ID, ChangeableEngineSchema.parse(name), state === 'removed')
  const [codingState, runtime] = coding.split(' ')
  if (runtime) storeAgent(db, ID, runtime, codingState === 'removed')
  if (lifecycle !== 'none')
    insertRow(sqlite, 'agent_lifecycle', {
      agent_id: ID,
      incarnation_id: 'one',
      state: lifecycle === 'removed' ? 'removed' : 'ready',
      operation_id: lifecycle === 'renamed' ? null : 'operation',
    })
  if (projection !== 'none')
    insertRow(sqlite, 'agents_proj', {
      id: ID,
      detail: JSON.stringify(projection === 'hermes' ? {} : { runtime: projection }),
    })
  if (left) insertRow(sqlite, 'hermes_left', { agent_id: ID, name: 'Lead', left_at: NOW })
  const move = (id: string, returned: string | null) =>
    insertRow(sqlite, 'hermes_copies', {
      ...{ id, agent_id: ID, to_engine: 'score', moved_at: NOW, returned_at: returned },
      ...{ sources: '[]', taken: '{}' },
    })
  // One that was taken back is always there: it must say nothing.
  move('old', NOW)
  if (openMove) move('open', null)
}

test('every combination of rows has the engine the table says', () => {
  const { sqlite } = db
  let seen = 0
  const used = new Set<number>()
  for (const profile of profiles)
    for (const coding of codings)
      for (const lifecycle of LIFECYCLES)
        for (const projection of PROJECTIONS)
          for (const left of BOTH)
            for (const openMove of BOTH) {
              const signs = lifecycle === 'made' || projection === 'hermes'
              const holder: Holder = !signs ? 'nobody' : openMove ? 'moved away' : 'hermes'
              const at = JSON.stringify({ profile, coding, lifecycle, projection, left, openMove })
              const rules = TABLE.flatMap(([p, c, h, answer], index) =>
                matches(p, profile) && matches(c, coding) && matches(h, holder)
                  ? [{ index, answer }]
                  : [],
              )
              expect(rules, at).toHaveLength(1)
              used.add(rules[0]!.index)
              const runtime = rules[0]!.answer.replace('<runtime>', coding.split(' ')[1] ?? '')
              sqlite.exec('SAVEPOINT one')
              store(profile, coding, lifecycle, projection, left, openMove)
              expect(runtimeOfAgent(sqlite, ID), at).toBe(runtime)
              const offered =
                runtime === 'hermes' ||
                runtime === 'score' ||
                OfferedCodingRuntimeSchema.safeParse(runtime).success
              expect(engineOf(sqlite, ID), at).toBe(offered ? runtime : null)
              // RT.CC-1: a switched program is an engine while its switch is on, and only then; no other changes with it.
              for (const id of SwitchedCodingRuntimeSchema.options)
                writeSwitch(sqlite, id, { on: true })
              const on = offered || isSwitched(runtime)
              expect(engineOf(sqlite, ID), at).toBe(on ? runtime : null)
              expect(isIdTaken(sqlite, ID), at).toBe(
                profile !== 'none' || coding !== 'none' || left,
              )
              // Moved from Hermes and removed since: it never comes back as Hermes's by itself.
              if (openMove && /^removed (score|codex)$/.test(profile) && coding === 'none')
                expect(isRemovedAgent(sqlite, ID), at).toBe(true)
              sqlite.exec('ROLLBACK TO one; RELEASE one')
              seen += 1
            }
  expect(seen).toBe(7 * 9 * 4 * 4 * 2 * 2)
  expect(used.size).toBe(TABLE.length)
})
