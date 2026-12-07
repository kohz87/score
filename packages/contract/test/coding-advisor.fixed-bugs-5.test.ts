// EG.5: 3.14.1 (52ff65ea..74fda27e) a Claude Code agent's own advisor must rank strictly above its model.
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  advisorChoicesFor,
  CLAUDE_ADVISOR_MODELS,
  ClaudeAdvisorModelSchema,
  claudeModelRank,
} from '../src/coding.ts'

const family = fc.constantFrom('haiku', 'sonnet', 'opus', 'fable')
const rankOf = { haiku: 1, sonnet: 2, opus: 3, fable: 4 } as const

test('model ids and aliases rank by family, whatever surrounds the family word', () => {
  fc.assert(
    fc.property(
      family,
      fc.constantFrom('', 'claude-', 'Claude-'),
      fc.constantFrom('', '-5-5', '-4-1-20260101', '[1m]'),
      fc.boolean(),
      (name, prefix, suffix, upper) => {
        const id = `${prefix}${upper ? name.toUpperCase() : name}${suffix}`
        expect(claudeModelRank(id)).toBe(rankOf[name])
      },
    ),
    { numRuns: 100 },
  )
})

test('an advisor choice is strictly above the model; an unknown model gets none; the default counts as Opus', () => {
  fc.assert(
    fc.property(fc.oneof(family, fc.constant(null), fc.stringMatching(/^[xyz]{1,8}$/)), (model) => {
      const choices = advisorChoicesFor(model)
      const rank = claudeModelRank(model)
      if (rank === null) expect(choices).toEqual([])
      for (const choice of choices) expect(claudeModelRank(choice)!).toBeGreaterThan(rank!)
      // Nothing above the model is left out.
      for (const choice of CLAUDE_ADVISOR_MODELS)
        if (rank !== null && claudeModelRank(choice)! > rank) expect(choices).toContain(choice)
    }),
    { numRuns: 100 },
  )
  expect(advisorChoicesFor(null)).toEqual(['fable'])
  expect(advisorChoicesFor('fable')).toEqual([])
  expect(advisorChoicesFor('haiku')).toEqual(['sonnet', 'opus', 'fable'])
})

// 74fda27e: a damaged stored value reads as "off" (null); a good one is kept as is.
test('the stored advisor value parses to a known model or null', () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.constantFrom(...CLAUDE_ADVISOR_MODELS), fc.string(), fc.constant(null)),
      (value) => {
        const parsed = ClaudeAdvisorModelSchema.safeParse(value).data ?? null
        const known = (CLAUDE_ADVISOR_MODELS as readonly unknown[]).includes(value)
        expect(parsed).toBe(known ? value : null)
      },
    ),
    { numRuns: 100 },
  )
})
