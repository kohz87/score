import { ENGINE_CAPABILITIES, type HermesCopyRequest, type HermesCopyTarget } from '@score/contract'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { moveFromHermes, type MoveDeps } from '../../src/domain/hermes-copy/apply.ts'
import { workAround } from '../../src/domain/hermes-copy/around.ts'
import { returnToHermes } from '../../src/domain/hermes-copy/back.ts'
import { copiedWork } from '../../src/domain/hermes-copy/copied-work.ts'
import { leaveInHermes, takeBackIn } from '../../src/domain/hermes-copy/leave.ts'
import { previewCopy } from '../../src/domain/hermes-copy/preview.ts'
import type { HermesSource } from '../../src/domain/hermes-copy/types.ts'
import type { DomainEventDraft, Ingest } from '../../src/hub/ingest.ts'
import { MODEL, withChangeWorld, type ChangeWorld } from '../engines/engine-change-helpers.ts'
import { NOTHING } from './copy-helpers.ts'

// Moves as the routes of RT.R7-7 will make them, over a Hermes that is made up.

export type Values = { [K in keyof HermesSource]: Awaited<ReturnType<HermesSource[K]>> }

/** For a whole file: Score's own agents can have jobs and tasks, as they will once those are joined. */
export function scoreHasWork(): void {
  const score = ENGINE_CAPABILITIES.score as { tasks: boolean; schedules: boolean }
  const { tasks, schedules } = score
  beforeAll(() => void Object.assign(score, { tasks: true, schedules: true }))
  afterAll(() => void Object.assign(score, { tasks, schedules }))
}

export interface MoveWorld extends ChangeWorld {
  root: string
  /** What Hermes has of each agent; a test changes it as the person would, there. */
  hermes: Map<string, Partial<Values>>
  /** Where each agent works in Hermes. */
  folders: Map<string, string | null>
  passwords: (string | undefined)[]
  deps: MoveDeps
  /** The request of a person who ticks everything that is offered; `over` says otherwise. */
  look(id: string, to?: HermesCopyTarget): Promise<HermesCopyRequest>
  move(id: string, over?: Partial<HermesCopyRequest>): ReturnType<typeof moveFromHermes>
  back(id: string): ReturnType<typeof returnToHermes>
  leave(id: string): ReturnType<typeof leaveInHermes>
  takeBack(id: string): void
}

/** Outside the ingest, so that a refusal is thrown at the test. The events are stored all the same. */
const inTx = <T extends { drafts: DomainEventDraft[] }>(
  db: ScoreDb,
  work: (sqlite: DatabaseSync, now: string) => T,
): T => db.tx((sqlite) => work(sqlite, new Date().toISOString()))

export function movesOver(
  { db, ingest }: { db: ScoreDb; ingest: Ingest },
  root: string,
): Omit<MoveWorld, keyof ChangeWorld> {
  const hermes = new Map<string, Partial<Values>>()
  const folders = new Map<string, string | null>()
  const passwords: (string | undefined)[] = []
  const source = Object.fromEntries(
    Object.keys(NOTHING).map((part) => [
      part,
      (id: string) =>
        Promise.resolve(
          structuredClone(hermes.get(id)?.[part as keyof Values] ?? NOTHING[part as keyof Values]),
        ),
    ]),
  ) as unknown as HermesSource
  const deps: MoveDeps = {
    ...{ db, ingest, source, work: copiedWork, hasKey: () => true },
    codexModels: () => Promise.resolve(['example-codex']),
    folderOf: (id) => Promise.resolve(folders.get(id) ?? null),
    policy: { home: root, forbidden: [join(root, '.hermes')] },
    workspaceBase: () => join(root, 'agents'),
    confirm: (password) => {
      passwords.push(password)
      return password === 'right' ? Promise.resolve() : Promise.reject(new Error('Wrong password'))
    },
  }
  const look: MoveWorld['look'] = async (agentId, to = 'score') => {
    const around = { ...deps, ...workAround(db.sqlite, agentId, new Date().toISOString()) }
    const { digest, parts } = await previewCopy(source, db.sqlite, agentId, to, around)
    const offered = (part: string) =>
      parts
        .find((one) => one.part === part)!
        .items.filter(({ result }) => result !== 'left')
        .map(({ id }) => id)
    return {
      ...{ digest, to, model: to === 'score' ? MODEL : null, keep: [] },
      ...{ notes: offered('notes'), skills: offered('skills') },
      ...{ jobs: offered('jobs'), tasks: offered('tasks') },
      ...(to === 'codex' ? { password: 'right' } : {}),
    }
  }
  return {
    ...{ root, hermes, folders, passwords, deps, look },
    move: async (id, over = {}) =>
      moveFromHermes(deps, id, { ...(await look(id, over.to)), ...over }),
    back: (id) => inTx(db, (sqlite, now) => returnToHermes(sqlite, copiedWork, id, now)),
    leave: (id) => inTx(db, (sqlite, now) => leaveInHermes(sqlite, id, now)),
    takeBack: (id) => void inTx(db, (sqlite, now) => takeBackIn(sqlite, id, now)),
  }
}

export async function withMoveWorld(
  hermes: string[],
  work: (world: MoveWorld) => Promise<void>,
): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'score-move-')))
  try {
    await withChangeWorld({ coders: [], writers: [], hermes }, async (world) => {
      const moves = movesOver(world, root)
      for (const id of hermes) {
        const folder = join(root, 'work', id)
        mkdirSync(folder, { recursive: true })
        moves.folders.set(id, folder)
      }
      await work({ ...world, ...moves })
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** Every row of every table, but the clock-like bookkeeping of the hub. */
export function everything(sqlite: DatabaseSync): Record<string, unknown[]> {
  const tables = sqlite
    .prepare(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'
       AND name != 'ingest_keys' ORDER BY name`,
    )
    .all() as { name: string }[]
  return Object.fromEntries(
    tables.map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]),
  )
}
