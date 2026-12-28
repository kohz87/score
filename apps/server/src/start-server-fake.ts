import type { ProviderKeys } from './auth/provider-keys.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { getScoreAgent } from './domain/score-agents/store.ts'
import type { HermesSource } from './domain/hermes-copy/types.ts'
import type { Orchestrator } from './domain/orchestration/executor.ts'
import type { EnginePort } from './engines/registry.ts'
import type { GoalServices } from './domain/goals/seam.ts'
import { makeFolders } from './fake/folders.ts'
import { fakeGoalPlace } from './fake/goal-place.ts'
import { madeUpGoals } from './fake/goals.ts'
import { madeUpTelegram } from './fake/telegram-routes.ts'
import { fakePort } from './fake/port.ts'
import { teamReply, type Rule } from './fake/replies.ts'
import { createCodeSample } from './fake/samples/code/seed.ts'
import { seedDemo, type DemoDeps } from './fake/samples/seed-work-samples.ts'
import { startStory } from './fake/story.ts'
import { makeFakeTeam } from './fake/team.ts'
import { seedFake } from './fake/team-seed.ts'
import {
  attachFakeLead,
  createHermesPort,
  extraFakeAgents,
  FakePort,
  jobsOfPort,
  type HermesPort,
  type HermesPortDeps,
} from './hermes/index.ts'
import type { TeamReplies } from './runtimes/score/fake-provider.ts'
import { TEAM_PROVIDER } from './fake/example-agents.ts'
import type { Clock } from './runtimes/score/types.ts'

// What only fake mode has (RT.R7-8): its team, its made-up answers and its story. Everything else of the server is the same as
// in live mode. Nothing here opens a connection or starts a program.

/** Hermes' port in live mode. In fake mode there is none, but for tests of the code that Hermes still has. */
export const createServerPort = (
  config: Config,
  deps: HermesPortDeps & { db: ScoreDb; frozen: () => string | null },
): HermesPort =>
  config.mode === 'live' || config.fakeHermes
    ? createHermesPort(config, deps)
    : fakePort(deps.db, deps.frozen)

/** The jobs that "move to Score" reads in fake mode: those of the made-up Hermes, or none. */
export const fakeJobs = (port: HermesPort): Pick<HermesSource, 'jobs'> =>
  port instanceof FakePort ? jobsOfPort(port) : { jobs: () => Promise.resolve([]) }

/** The made-up Hermes has no models: a scripted lead stands in, with the same tools. */
export function joinFakeHermes(port: HermesPort, orchestrator: Orchestrator): void {
  if (port instanceof FakePort) attachFakeLead(port, orchestrator)
}

const OWNER = 'builder'

export interface FakeMode {
  replies: TeamReplies
  code: ReturnType<typeof createCodeSample>['options'] | undefined
  telegram: ReturnType<typeof madeUpTelegram>
  goals: GoalServices
  goalPlace: typeof fakeGoalPlace | undefined
  /** Before the first list of agents. */
  makeTeam(db: ScoreDb, keys: Pick<ProviderKeys, 'seal'>): void
  /** Once the team room exists. */
  seed(deps: Omit<DemoDeps, 'folder'>): Promise<void>
  /** Last of the start. */
  tell(deps: { db: ScoreDb; port: EnginePort; onError(this: void, error: unknown): void }): void
  /** First of the end: the story asks for nothing more. */
  stop(): Promise<void> | undefined
  /** Once no agent works in them. */
  removeFolders(): void
}

/** Undefined in live mode. */
export function fakeModeOf(config: Config, clock: Clock): FakeMode | undefined {
  if (config.mode !== 'fake') return undefined
  const rules: Rule[] = []
  const sample = config.demoSamples ? createCodeSample(clock) : undefined
  let removeFolders: (() => void) | undefined
  let story: ReturnType<typeof startStory> | undefined
  return {
    replies: {
      providerId: TEAM_PROVIDER,
      first: (request, input) => teamReply(request, input, rules),
      sleep: (ms, signal) => clock.sleep(ms / config.fakeSpeed, signal),
    },
    code: sample?.options,
    telegram: madeUpTelegram(),
    goals: madeUpGoals,
    // Without made-up programs nothing in fake mode could work on a goal.
    goalPlace: process.env['SCORE_CODING_FAKE_CLI'] ? fakeGoalPlace : undefined,
    makeTeam(db, keys) {
      const now = clock.now()
      const keep = new Set(config.fakeHermes ? extraFakeAgents().map(({ id }) => id) : [])
      const ids = makeFakeTeam(db, keys, { keep, now })
      removeFolders = makeFolders(db.sqlite, ids, new Date(now).toISOString())
    },
    async seed(deps) {
      seedFake(deps.db)
      if (!sample) return
      const folder = getScoreAgent(deps.db.sqlite, OWNER)?.workspace ?? null
      await seedDemo({ ...deps, folder })
      const rule = sample.seed({ db: deps.db, folder })
      if (rule) rules.push(rule)
    },
    tell({ db, port, onError }) {
      story = startStory({ db, port, speed: config.fakeSpeed, loop: config.fakeLoop, onError })
    },
    stop: () => story?.close(),
    removeFolders: () => removeFolders?.(),
  }
}
