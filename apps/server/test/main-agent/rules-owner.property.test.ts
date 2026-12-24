import { ACTION_KINDS, DEFAULT_ACTION_RULES, type ActionRules } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { homeRules, removeRules, rulesFor, setRule } from '../../src/domain/main-agent/rules.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { homeWorld } from './helpers.ts'

// U5-1n: whose the rules are, in any order of choosing, setting, removing and an id that comes back.

engineSuite()
const AGENTS = ['lead', 'builder'] as const
const agent = fc.constantFrom(...AGENTS)
const step = fc.oneof(
  fc.record({ op: fc.constant('main' as const), who: fc.option(agent) }),
  fc.record({
    op: fc.constant('set' as const),
    who: agent,
    kind: fc.constantFrom(...ACTION_KINDS),
    rule: fc.constantFrom('do' as const, 'ask' as const, 'never' as const),
  }),
  fc.record({ op: fc.constant('remove' as const), who: agent }),
)
const met = { refused: 0, kept: 0, forgotten: 0 }

test('U5-1n: only the main agent’s rules count or can be set, each agent has its own, and removing one leaves none', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 5, maxLength: 30 }), async (steps) => {
      const w = homeWorld()
      try {
        const { sqlite } = w.db
        let main: string | null = homeRules(sqlite)?.agentId ?? null
        const kept = new Map<string, ActionRules>()
        const of = (who: string) => kept.get(who) ?? DEFAULT_ACTION_RULES
        for (const one of steps) {
          const at = w.tick()
          if (one.op === 'main') {
            w.db.tx((tx) => void chooseMain(tx, one.who, at))
            main = one.who
            if (main && kept.has(main)) met.kept += 1
          } else if (one.op === 'remove') {
            w.db.tx((tx) => removeRules(tx, one.who))
            if (kept.delete(one.who)) met.forgotten += 1
          } else {
            const set = () =>
              w.db.tx((tx) => setRule(tx, { agentId: one.who, kind: one.kind, rule: one.rule, verified: true }, at)) // prettier-ignore
            if (one.who === main) {
              set()
              kept.set(one.who, { ...of(one.who), [one.kind]: one.rule })
            } else {
              met.refused += 1
              expect(set).toThrow('Another agent is your main agent')
            }
          }
          expect(homeRules(sqlite)).toEqual(main && { agentId: main, rules: of(main) })
          for (const who of AGENTS)
            expect(rulesFor(sqlite, who)).toEqual(who === main ? of(who) : null)
        }
      } finally {
        await w.close()
      }
    }),
    { numRuns: 30 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(10)
}, 60_000)
