import { RuntimeSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { personaWords } from './persona-model.ts'

test('a Hermes agent, also one without a runtime, and a Score agent have two texts', () => {
  for (const runtime of [undefined, 'hermes', 'score'] as const)
    expect(personaWords({ runtime })).toEqual({
      title: 'Profile',
      persona: 'Persona',
      instructions: 'Instructions',
      single: null,
    })
})

test('a coding program takes one text', () => {
  for (const runtime of ['codex', 'claude-code', 'antigravity', 'opencode'] as const)
    expect(personaWords({ runtime })).toEqual({
      title: 'Personality and instructions',
      persona: null,
      instructions: null,
      single: 'Personality and instructions',
    })
})

test('exactly one of the single text and the pair is set, for every runtime there is', () => {
  for (const runtime of [undefined, ...RuntimeSchema.options]) {
    const { title, persona, instructions, single } = personaWords({ runtime })
    expect(title).not.toBe('')
    expect((persona === null) === (instructions === null)).toBe(true)
    expect((single === null) !== (persona === null)).toBe(true)
  }
})
