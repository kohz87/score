import { expect, test } from 'vitest'
import {
  AgentSummarySchema,
  CodingRuntimeSchema,
  ENGINE_CAPABILITIES,
  ChangeableEngineSchema,
  EngineSchema,
  OfferedCodingRuntimeSchema,
  PersonalCodingRuntimeSchema,
  defaultQuotaFloor,
  isPersonalRuntime,
  RequestedCodingRuntimeSchema,
  RuntimeSchema,
} from '../src/index.ts'

test('the known lists hold every offered one', () => {
  for (const engine of EngineSchema.options) expect(RuntimeSchema.options).toContain(engine)
  for (const runtime of CodingRuntimeSchema.options)
    expect(RuntimeSchema.options).toContain(runtime)
  for (const runtime of OfferedCodingRuntimeSchema.options) {
    expect(CodingRuntimeSchema.options).toContain(runtime)
    expect(RequestedCodingRuntimeSchema.options).toContain(runtime)
    expect(EngineSchema.options).toContain(runtime)
  }
})

test('a personal program is offered and works like Codex, with more of the plan kept', () => {
  for (const runtime of OfferedCodingRuntimeSchema.options)
    expect(isPersonalRuntime(runtime)).toBe(runtime !== 'codex')
  for (const runtime of PersonalCodingRuntimeSchema.options) {
    expect(OfferedCodingRuntimeSchema.options).toContain(runtime)
    expect(RequestedCodingRuntimeSchema.options).toContain(runtime)
    expect(EngineSchema.options).toContain(runtime)
    expect(ChangeableEngineSchema.options).not.toContain(runtime)
    // It works for the person only: nothing from outside starts it. Antigravity takes no steps of jobs either: it can leave
    // work behind that it scheduled itself.
    expect(ENGINE_CAPABILITIES[runtime]).toEqual({
      ...ENGINE_CAPABILITIES.codex,
      outside: false,
      ...(runtime === 'antigravity' && { worker: false }),
    })
    expect(defaultQuotaFloor(runtime)).toBe(20)
  }
  expect(defaultQuotaFloor('codex')).toBe(10)
})

test('every engine has a row; Score’s own works in rooms, leads and asks, on models of its own providers', () => {
  expect(Object.keys(ENGINE_CAPABILITIES).sort()).toEqual([...EngineSchema.options].sort())
  const { apiCost, ownProviders, rewind, rooms, lead, worker, approvals, ...more } =
    ENGINE_CAPABILITIES.score
  // RT.R4-9.
  const { compact, memory, skills, subagents, tasks, schedules, screen, outside, ...rest } = more
  expect({ compact, memory, skills, subagents }).toEqual({
    compact: true,
    memory: true,
    skills: true,
    subagents: true,
  })
  expect({ rooms, lead, worker, approvals }).toEqual({
    rooms: true,
    lead: true,
    worker: true,
    approvals: true,
  })
  // `screen` with RT.R6-8.
  expect({ tasks, schedules, screen, outside }).toEqual({
    ...{ tasks: true, schedules: true, screen: true },
    outside: true,
  })
  expect({ apiCost, ownProviders, rewind }).toEqual({
    apiCost: true,
    ownProviders: true,
    rewind: 'yes',
  })
  for (const engine of EngineSchema.options)
    expect(ENGINE_CAPABILITIES[engine].ownProviders).toBe(engine === 'score')
  expect(Object.values(rest).every((can) => can === false)).toBe(true)
  expect(ENGINE_CAPABILITIES.codex).toMatchObject({ lead: false, worker: true, rewind: 'fresh' })
  expect(ENGINE_CAPABILITIES.codex).toMatchObject({ tasks: false, schedules: false })
})

test('work from outside is for every engine but the programs on the person’s own plan (RT.U3-16)', () => {
  // `originRefusal` stops exactly those when a turn begins: a trigger must not offer what would be refused then.
  for (const engine of EngineSchema.options)
    expect(ENGINE_CAPABILITIES[engine].outside, engine).toBe(!isPersonalRuntime(engine))
})

test('an agent summary keeps a null engine apart from a missing one', () => {
  const agent = {
    id: 'builder',
    name: 'Builder',
    role: '',
    style: { color: '#19C39A', shape: 'hexagon' },
    status: 'offline',
    activity: null,
    model: null,
    served: false,
    runtime: 'opencode',
  }
  expect(AgentSummarySchema.parse({ ...agent, engine: null }).engine).toBeNull()
  expect(AgentSummarySchema.parse(agent).engine).toBeUndefined()
  expect(AgentSummarySchema.safeParse({ ...agent, engine: 'opencode' }).success).toBe(false)
})
