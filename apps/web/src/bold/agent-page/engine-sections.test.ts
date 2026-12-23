import { ENGINE_CAPABILITIES, EngineSchema, RuntimeSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { AGENT_SECTIONS } from './agent-sections.ts'
import { agentCan, agentEngine, sectionGap } from './engine-sections.ts'

// Every engine and every section: a new one of either must be decided here.
const LINES: Record<string, Partial<Record<string, string>>> = {
  hermes: {},
  codex: { 'agent-memory-skills': 'Codex agents don’t have memory or skills in Score.' },
  'claude-code': {
    'agent-memory-skills': 'Claude Code agents don’t have memory or skills in Score.',
  },
  antigravity: {
    'agent-memory-skills': 'Antigravity agents don’t have memory or skills in Score.',
  },
  // RT.R3-16: its place, its Never rules and its connectors are on the page; since RT.R4-9 its memory and skills too.
  score: {},
}

test('each section of each engine has its content or its one line', () => {
  expect(Object.keys(LINES).sort()).toEqual([...EngineSchema.options].sort())
  for (const engine of EngineSchema.options)
    for (const { id } of AGENT_SECTIONS)
      expect(sectionGap({ engine, runtime: engine }, id), `${engine} ${id}`).toBe(
        LINES[engine]![id] ?? null,
      )
})

test('the memory line and the engine’s capabilities never disagree', () => {
  for (const engine of EngineSchema.options) {
    const can = ENGINE_CAPABILITIES[engine]
    expect(sectionGap({ engine }, 'agent-memory-skills') === null).toBe(can.memory || can.skills)
  }
})

test('a row that names only its runtime is read the same; a removed engine can nothing and claims nothing', () => {
  expect(agentEngine({})).toBe('hermes')
  for (const runtime of RuntimeSchema.options) {
    const engine = EngineSchema.safeParse(runtime).data ?? null
    expect(agentEngine({ runtime })).toBe(engine)
    if (engine === null) {
      expect(agentCan({ runtime }, 'screen')).toBe(false)
      expect(sectionGap({ runtime }, 'agent-memory-skills')).toBeNull()
    }
  }
  expect(agentEngine({ engine: null, runtime: 'hermes' })).toBeNull()
})
