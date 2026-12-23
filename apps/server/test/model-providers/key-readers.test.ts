import { EngineSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { keyReaders } from '../../src/domain/key-readers.ts'
import { agent } from './model-providers-helpers.ts'

test('who can read a key, for every engine and every fact (design 5.3)', () => {
  for (const codexConfined of [false, true])
    for (const confinedScoreLocal of [false, true])
      for (const engine of [...EngineSchema.options, null]) {
        const named = keyReaders([agent('lead', engine)], { codexConfined, confinedScoreLocal })
        // Claude Code runs as the person's own account; Antigravity's lock hides the keys (RT.CC-4); both since they came back (decisions 200, 201).
        const reads =
          engine === 'codex'
            ? !codexConfined
            : engine !== null && ['hermes', 'claude-code'].includes(engine)
        expect(named).toEqual(reads ? [{ agentId: 'lead', name: 'The lead', engine }] : [])
      }
})

test('sorted by id; a summary without an engine goes by its runtime', () => {
  const old = agent('builder')
  delete old.engine
  const facts = { codexConfined: true, confinedScoreLocal: false }
  const team = [agent('lead'), { ...old, id: 'coder', runtime: 'codex' as const }, old]
  expect(keyReaders(team, facts).map((reader) => reader.agentId)).toEqual(['builder', 'lead'])
})
