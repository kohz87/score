import { ENGINE_CAPABILITIES, type RoutineSummary, type TaskDetail } from '@score/contract'
import type { ScoreDb } from '../../src/db/index.ts'
import { deriveTaskEvents } from '../../src/domain/tasks.ts'
import type { HermesJob } from '../../src/domain/hermes-copy/types.ts'
import { ownWork, type OwnWorkDeps } from '../../src/engines/own-work.ts'
import { enginePort, type EnginePort } from '../../src/engines/registry.ts'
import { jobsOfPort } from '../../src/hermes/fake/copy-source.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { storeAgent, storeProfile, type Call } from './engines-helpers.ts'

// The way in as RT.R5-7 will put it together: Score's stores and a Hermes port behind one composite port.

export const NOW = Date.parse('2026-12-23T08:00:00.000Z')

/** Whether the engines take tasks and repeating jobs, in memory, and the way back. */
export function engineTakesWork(
  engine: 'score' | 'codex' | 'claude-code',
  on: boolean,
): () => void {
  const own = ENGINE_CAPABILITIES[engine] as { tasks: boolean; schedules: boolean }
  const { tasks, schedules } = own
  Object.assign(own, { tasks: on, schedules: on })
  return () => void Object.assign(own, { tasks, schedules })
}

export function withOwnWork(
  port: HermesPort | EnginePort,
  { db, ingest, clock }: { db: ScoreDb; ingest: Pick<Ingest, 'submit'>; clock?: () => number },
  wake: () => void = () => undefined,
  source: OwnWorkDeps['source'] = jobsOfPort(port),
): EnginePort {
  const guarded = enginePort({ port, db })
  return enginePort({
    port: guarded,
    own: ownWork({
      ...{ db, ingest, guarded, wake, source, ...(clock ? { clock } : {}) },
      engineOf: guarded.engines.engineOf,
    }),
  })
}

export const hermesTask = (id: string, assignee: string | null): TaskDetail => ({
  ...{ id, key: id, title: `Hermes ${id}`, column: 'planned', hermesStatus: 'todo', assignee },
  ...{ reviewer: null, roomId: null, badge: null, progress: null, elapsedSec: null, note: null },
  ...{ updatedAt: '2026-12-22T00:00:00.000Z', body: '', createdBy: 'you', steps: [], activity: [] },
  ...{ pendingApproval: null, dependsOn: [], blocks: [], runIds: [] },
})
export const hermesJob = (id: string, change: Partial<RoutineSummary> = {}): RoutineSummary => ({
  ...{ id, title: `Hermes ${id}`, schedule: '0 9 * * *', description: 'Sum up.', enabled: true },
  ...{ lastRunAt: null, nextRunAt: null, model: null, provider: null, descriptionComplete: true },
  ...change,
})

/** A Hermes that keeps what it is told and writes down each call. `fails`: what every read of a list does instead. */
export function hermesStandIn(tasks: TaskDetail[], jobs: RoutineSummary[]) {
  const calls: Call[] = []
  const h = { calls, tasks, jobs, fails: null as null | (() => Promise<never>) }
  const ownerOf = (id: string) => id.split(':')[0]
  const answers: Partial<Record<keyof HermesPort, (...args: never[]) => unknown>> = {
    listTasks: (filter?: { agent?: string }) =>
      h.fails?.() ??
      h.tasks.filter((one) => filter?.agent === undefined || one.assignee === filter.agent),
    getTask: (id: string) => h.tasks.find((one) => one.id === id),
    patchTask: (id: string) => h.tasks.find((one) => one.id === id),
    taskAction: () => ({ hermesStatus: 'ready' }),
    listRoutines: (agentId: string) =>
      h.fails?.() ?? h.jobs.filter((one) => ownerOf(one.id) === agentId),
    patchRoutine: (id: string) => h.jobs.find((one) => one.id === id),
    pinFollowingRoutines: () => [],
  }
  const port = new Proxy({} as Record<string, unknown>, {
    get: (_, method) =>
      method === 'executionHold'
        ? () => null
        : async (...args: unknown[]) => {
            calls.push({ method: String(method), args })
            return answers[method as keyof HermesPort]?.(...(args as never[]))
          },
  })
  return Object.assign(h, { port: port as unknown as HermesPort })
}
export type HermesStandIn = ReturnType<typeof hermesStandIn>

/**
 * Agents of three engines: `builder` and `rj_x` are Hermes', `reviewer` Score's, `designer` Codex'. Hermes has a profile of
 * each name, with a task and a job.
 */
export const HERMES = ['builder', 'rj_x']
export const OTHERS = ['reviewer', 'designer']
export function ownWorld(db: ScoreDb) {
  storeProfile(db, 'reviewer', 'score')
  storeAgent(db, 'designer', 'codex')
  const all = [...HERMES, ...OTHERS]
  const hermes = hermesStandIn(
    all.map((id) => hermesTask(`t_${id}`, id)),
    all.map((id) => hermesJob(`${id}:j1`)),
  )
  const ingest = createIngest(db, { clock: () => NOW, deriveEvents: deriveTaskEvents })
  let woken = 0
  /** What a job in Hermes has that its list doesn't say, by the id in that list. */
  const more = new Map<string, Partial<HermesJob>>()
  // Read from the files in live mode, so it is no call of the port.
  const listed = jobsOfPort({
    listRoutines: async (agentId) => hermes.jobs.filter((one) => one.id.startsWith(`${agentId}:`)),
  })
  const source = {
    jobs: async (agentId: string) =>
      (await listed.jobs(agentId)).map((job) => ({ ...job, ...more.get(`${agentId}:${job.id}`) })),
  }
  const wake = () => void (woken += 1)
  const port = withOwnWork(hermes.port, { db, ingest, clock: () => NOW }, wake, source)
  return { hermes, ingest, more, port, woken: () => woken }
}
