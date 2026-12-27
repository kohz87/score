import { CodingRuntimeSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { GUARD_RULES } from '../../src/engines/guard.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import { insertRow } from '../db-helpers.ts'
import '../helpers/fast-check-seed.ts'
import { migrated, NOW, recordingPort, registryOver, storeAgent } from './engines-helpers.ts'

// RT.R1b: no call for an agent of another engine reaches the Hermes profile of the same name. The method list is the port's
// own: the types make a new method fail to compile here until it says how an agent could be named in its arguments.

type Method = keyof Required<HermesPort>
/** Each entry is one way to name the agent. */
type Ways = (id: string) => unknown[][]

const first: Ways = (id) => [[id, 'x', 'y']]
const inRequest: Ways = (id) => [[{ agentId: id }]]
const routine: Ways = (id) => [[`${id}:job`, {}, 'key']]
const list: Ways = (id) => [[{ from: 0, to: 1, sinceMs: 0, agentIds: ['lead', id] }]]
const task =
  (...before: unknown[]): Ways =>
  (id) => [
    [...before, { assignee: id }],
    [...before, { reviewer: id }],
    [...before, { assignee: 'lead', reviewer: id }],
  ]

/** Methods whose arguments and answers name no agent. */
const NO_AGENT = 'names no agent'

const WAYS: { readonly [K in Method]: Ways | typeof NO_AGENT } = {
  mode: NO_AGENT,
  start: NO_AGENT,
  stop: NO_AGENT,
  status: NO_AGENT,
  executionHold: NO_AGENT,
  sessionContinuation: NO_AGENT,
  listAgents: () => [[]],
  listAgentDetails: () => [[]],
  startRun: inRequest,
  stopRun: inRequest,
  rewindSession: inRequest,
  compactSession: inRequest,
  sessionContext: inRequest,
  answerQuestion: inRequest,
  deliverDecision: (id) => [[{ profile: id, runId: null }]],
  listTasks: (id) => [[{ agent: id }]],
  getTask: NO_AGENT,
  createTask: task(),
  patchTask: task('t-1'),
  taskAction: (id) => [[{ taskId: 't-1', action: 'comment', text: 'x', author: id }]],
  reportFacts: list,
  journeyFacts: list,
  sessionCosts: list,
  reportHistoryRows: (id) => [[0, ['lead', id]]],
  listOutsideSessions: (id) => [[['lead', id]]],
  readOutsideSession: first,
  botScreenStatus: first,
  botScreenFrame: first,
  botScreenHeld: first,
  botScreenTake: first,
  botScreenInput: first,
  botScreenHeartbeat: first,
  botScreenHandBack: first,
  listRoutines: first,
  createRoutine: first,
  pinFollowingRoutines: first,
  patchRoutine: routine,
  deleteRoutine: routine,
  runRoutine: routine,
  readRoutineOutputs: routine,
  moveRoutine: (id) => [
    [`${id}:job`, 'lead', 'key'],
    ['lead:job', id, 'key'],
  ],
  readAgentFile: first,
  writeAgentFile: first,
  setAgentModel: first,
  readModelSettings: first,
  updateModelSettings: first,
  listSkills: first,
  installSkill: first,
  setSkillEnabled: first,
  searchSkillHub: NO_AGENT,
  listMemory: first,
  addMemory: first,
  deleteMemory: first,
  listAgentChannels: first,
  setToolEnabled: first,
  readWorkspaceConfig: first,
  setWorkspaceCwd: first,
  readRunsOn: first,
  setRunsOn: first,
  readAgentTodos: first,
  listPlugins: first,
  setPluginEnabled: first,
  readApprovals: first,
  updateApprovals: first,
  mcpTools: first,
  interactiveCommand: first,
  restartGateway: first,
  listProviders: NO_AGENT,
  listModels: NO_AGENT,
  connectProvider: NO_AGENT,
  getSignIn: NO_AGENT,
  cancelSignIn: NO_AGENT,
  addProviderKey: NO_AGENT,
  addLocalProvider: NO_AGENT,
  removeProvider: NO_AGENT,
  listConnections: () => [[]],
  addToolServer: NO_AGENT,
  removeToolServer: NO_AGENT,
  connectMessaging: NO_AGENT,
  messagingFields: NO_AGENT,
  saveMessaging: (id) => [['telegram', { agentId: id }]],
  removeMessaging: (id) => [['telegram', id]],
  checkHermes: NO_AGENT,
  acceptHermes: NO_AGENT,
  searchConfig: NO_AGENT,
  previewConfig: NO_AGENT,
  applyConfig: NO_AGENT,
  subagentSetup: () => [[]],
  applySubagentSetup: (id) => [
    [[id], {}],
    [['lead', id], {}],
  ],
  refreshSubagentPolicies: NO_AGENT,
  subagentConfig: first,
  setSubagentConfig: first,
  profileInventory: (id) => [[id], ['lead', id]],
  profileExportPath: first,
  profileStep: (id) => [
    ['create_profile', { targetName: id }],
    ['create_profile', { targetName: 'lead', input: { cloneFrom: id } }],
  ],
  describeProfile: first,
}

const METHODS = Object.keys(WAYS) as Method[]
const NAMING = METHODS.filter((method) => WAYS[method] !== NO_AGENT)

/** Ids Hermes accepts, `lead` (always Hermes's here) aside. */
const id = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,20}$/).filter((value) => value !== 'lead')

test('no method of the port reaches a profile for an agent of another engine', async () => {
  const db = migrated()
  const stored = fc.record({
    id,
    runtime: fc.constantFrom(...CodingRuntimeSchema.options),
    removed: fc.boolean(),
    /** RT.R7-4: a Hermes agent that was left there, instead of one of another engine. */
    left: fc.boolean(),
  })
  await fc.assert(
    fc.asyncProperty(stored, async ({ id, runtime, removed, left }) => {
      db.sqlite.exec('DELETE FROM coding_agents; DELETE FROM hermes_left')
      if (left) insertRow(db.sqlite, 'hermes_left', { agent_id: id, name: id, left_at: NOW })
      else storeAgent(db, id, runtime, removed)
      const agents = [{ id: 'lead' }, { id }]
      const raw = recordingPort({
        listAgents: agents,
        listAgentDetails: agents,
        subagentSetup: { agents: [{ agentId: 'lead' }, { agentId: id }] },
        listConnections: { toolServers: [{ usedBy: ['lead', id] }, { usedBy: 'everyone' }] },
      })
      const port = registryOver(db, raw.port) as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >
      for (const method of NAMING)
        for (const args of (WAYS[method] as Ways)(id)) {
          raw.calls.length = 0
          let answer: unknown
          let refused: unknown
          try {
            answer = await port[method]!(...args)
          } catch (error) {
            refused = error
          }
          const kind = GUARD_RULES[method].kind
          if (kind === 'ids') {
            expect(refused, method).toMatchObject({ code: left ? 'agent_removed' : 'unsupported' })
            expect(raw.calls, method).toEqual([])
          } else {
            expect(refused, method).toBeUndefined()
            expect(raw.calls, method).toHaveLength(1)
            // Neither the question nor the answer names it; the Hermes agent beside it is still there.
            expect(named(raw.calls[0]!.args), method).not.toContain(id)
            expect(named(answer), method).not.toContain(id)
            expect(named(kind === 'ask' ? raw.calls[0]!.args : answer), method).toContain('lead')
          }
        }
    }),
    { numRuns: 40 },
  )
})

/** Every string inside a value. */
function named(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(named) : []
}

test('the same calls for a Hermes agent go through unchanged', async () => {
  const db = migrated()
  await fc.assert(
    fc.asyncProperty(id, async (id) => {
      const raw = recordingPort({
        listAgents: [],
        listAgentDetails: [],
        subagentSetup: { agents: [] },
        listConnections: { toolServers: [] },
      })
      const port = registryOver(db, raw.port) as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >
      for (const method of NAMING)
        for (const args of (WAYS[method] as Ways)(id)) {
          raw.calls.length = 0
          await port[method]!(...args)
          expect(raw.calls).toEqual([{ method, args }])
        }
    }),
    { numRuns: 10 },
  )
})

test('the methods that name no agent are exactly the open ones', () => {
  const open = METHODS.filter((method) => GUARD_RULES[method].kind === 'open')
  expect(open).toEqual(METHODS.filter((method) => WAYS[method] === NO_AGENT))
  expect(Object.keys(GUARD_RULES).sort()).toEqual([...METHODS].sort())
})

test('a method without a rule is refused, also one an adapter really has', () => {
  const db = migrated()
  const raw = recordingPort()
  const port = registryOver(db, raw.port) as unknown as Record<string, () => unknown>
  expect(() => port['brandNew']!()).toThrow(/no rule for brandNew/)
  expect(raw.calls).toEqual([])

  // Walk the fake adapter: whatever it has beyond the port cannot be called through the guard.
  const fake = new FakePort(1, { db }, false)
  const guarded = registryOver(db, fake) as unknown as Record<string, () => unknown>
  const own = new Set<string>()
  for (let at: object = fake; at !== Object.prototype; at = Object.getPrototypeOf(at) as object)
    for (const name of Object.getOwnPropertyNames(at))
      if (name !== 'constructor' && !Object.hasOwn(GUARD_RULES, name)) own.add(name)
  const methods = [...own].filter(
    (name) => typeof (fake as unknown as Record<string, unknown>)[name] === 'function',
  )
  expect(methods.length).toBeGreaterThan(0)
  for (const name of methods) expect(() => guarded[name]!(), name).toThrow(/no rule/)
})
