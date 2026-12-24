import {
  ACTION_KINDS,
  DEFAULT_ACTION_RULES,
  type ActionKind,
  type ActionRule,
  type ActionRules,
} from '@score/contract'
import { expect, test } from 'vitest'
import { withRules } from '../../src/runtimes/score/actions/rules.ts'
import type { Kind } from '../../src/runtimes/score/actions/words.ts'
import { grantKey, type GateDecision } from '../../src/runtimes/score/tools/gate-rules.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

// RT.U5-1, step B: every decision of the table × every one or two kinds × every rule for them × shown or not × an earlier yes.
// A rule only narrows.

const PLACE: Place = { sandbox: 'docker', network: true, folder: '/w' }
const CALL: CheckedCall = {
  ...{ tool: 'mcp', serverId: 's', address: 'a', name: 'n', toolDigest: 'd', args: {} },
}
const KEY = grantKey(CALL, PLACE, [])
const TABLE: GateDecision[] = [
  { do: 'run', by: 'table' },
  { do: 'run', by: 'off' },
  { do: 'run', by: 'go_ahead' },
  { do: 'run', by: 'profile' },
  { do: 'run', by: 'grant', grantKey: KEY },
  { do: 'block', text: 'no' },
  { do: 'error', text: 'broken' },
  { do: 'ask', reason: 'why', keys: ['k'], grantKey: KEY },
]
const KINDS: readonly Kind[] = [...ACTION_KINDS, 'money', 'unknown']
const RULES: readonly ActionRule[] = ['do', 'ask', 'never']
const ONCE: readonly Kind[] = ['give', 'meeting', 'send', 'publish', 'delete', 'buy']
const hasRule = (kind: Kind): kind is ActionKind => kind !== 'money' && kind !== 'unknown'
/** How much a decision allows. */
const width = (decision: GateDecision) =>
  decision.do === 'run' ? 2 : decision.do === 'ask' ? 1 : 0

function* scenes() {
  for (const table of TABLE)
    for (const one of KINDS)
      for (const two of [null, ...KINDS])
        for (const first of RULES)
          for (const second of RULES)
            for (const shown of [true, false])
              for (const granted of [true, false]) {
                const rules: ActionRules = { ...DEFAULT_ACTION_RULES }
                if (hasRule(one)) rules[one] = first
                if (two !== null && hasRule(two)) rules[two] = second
                yield { table, kinds: two === null ? [one] : [one, two], rules, shown, granted }
              }
}

test('a rule never allows more than the table, “never” and “only you” win over everything, and an unknown kind asks', () => {
  let seen = 0
  for (const scene of scenes()) {
    const { table, kinds, rules, shown, granted } = scene
    const answer = withRules(
      ...([table, CALL, PLACE] as const),
      {
        browser: null,
        grants: new Set(granted ? [KEY] : []),
        shown: shown ? { ok: true, text: 'x' } : { ok: false, why: 'too_long' },
      },
      { rules, kinds },
    )
    seen += 1
    const at = JSON.stringify(scene)
    expect(width(answer), at).toBeLessThanOrEqual(width(table))
    if (table.do === 'block' || table.do === 'error') {
      expect(answer, at).toBe(table)
      continue
    }
    const says = (rule: ActionRule) => kinds.some((kind) => hasRule(kind) && rules[kind] === rule)
    if (kinds.includes('money') || says('never')) {
      expect(answer.do, at).toBe('block')
      continue
    }
    if (!says('ask') && !kinds.includes('unknown')) {
      expect(answer, at).toBe(table)
      continue
    }
    const once = kinds.some((kind) => ONCE.includes(kind) && hasRule(kind) && rules[kind] === 'ask')
    // Only a yes of the person lets it run, and never an earlier one where each is asked about by itself.
    if (answer.do === 'run') {
      expect([once, answer.by, answer.grantKey], at).toEqual([false, 'grant', KEY])
      expect(granted || (table.do === 'run' && table.by === 'grant'), at).toBe(true)
    }
    if (once) expect(answer.do, at).toBe(shown ? 'ask' : 'error')
    if (once && answer.do === 'ask') expect(answer.covers, at).toBe('once')
  }
  expect(seen).toBe(TABLE.length * 10 * 11 * 9 * 4)
})

test('nothing is asked twice: work that waits by itself gets no card, and a card says both reasons', () => {
  const facts = {
    browser: null,
    grants: new Set<string>(),
    shown: { ok: true, text: 'x' },
  } as const
  const run = TABLE[0]!
  const give = (name: string, rule: ActionRule) =>
    withRules(run, { tool: 'own', name, args: {} }, PLACE, facts, {
      rules: { ...DEFAULT_ACTION_RULES, give: rule },
      kinds: ['give'],
    })
  expect([give('tasks.give', 'ask'), give('tasks.create', 'ask')]).toEqual([run, run])
  expect(give('score_handoff', 'ask')).toMatchObject({ do: 'ask', covers: 'once' })
  expect(give('tasks.give', 'never').do).toBe('block')
  const both = withRules(TABLE.at(-1)!, CALL, PLACE, facts, {
    rules: DEFAULT_ACTION_RULES,
    kinds: ['send', 'unknown'],
  })
  expect(both).toMatchObject({
    ...{ do: 'ask', keys: ['k'] },
    reason:
      'Your rule for “Send mail or a message” is “Ask me”. Score can’t tell what kind of action this is, so it asks. why',
  })
})
