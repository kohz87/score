import {
  ACTION_KINDS,
  DEFAULT_ACTION_RULES,
  type ActionKind,
  type ActionRule,
  type ActionRules,
} from '@score/contract'
import { expect, test } from 'vitest'
import { withRules } from '../../src/runtimes/score/actions/rules.ts'
import { sortCall } from '../../src/runtimes/score/actions/kinds.ts'
import type { Kind } from '../../src/runtimes/score/actions/words.ts'
import { cardText } from '../../src/runtimes/score/tools/card.ts'
import { grantKey, type GateDecision } from '../../src/runtimes/score/tools/gate-rules.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

// RT.U5-1, step B: every decision of the table × every one or two kinds × every rule for them × shown or not × an earlier yes.
// A rule only narrows. `code`: a program of the project after words from outside.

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
const KINDS: readonly Kind[] = [...ACTION_KINDS, 'money', 'unknown', 'code']
const RULES: readonly ActionRule[] = ['do', 'ask', 'never']
const ONCE: readonly Kind[] = ['give', 'meeting', 'send', 'publish', 'delete', 'buy']
const hasRule = (kind: Kind): kind is ActionKind => (ACTION_KINDS as readonly Kind[]).includes(kind)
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
              for (const [granted, buy] of [
                [true, 'never'],
                [false, 'never'],
                [true, 'do'],
                [false, 'do'],
              ] as const) {
                // prettier-ignore
                const rules: ActionRules = { ...DEFAULT_ACTION_RULES, buy }
                if (hasRule(one)) rules[one] = first
                if (two !== null && hasRule(two)) rules[two] = second
                yield { table, kinds: two === null ? [one] : [one, two], rules, shown, granted }
              }
}

test('a rule never allows more than the table, “never” and “only you” win over everything, and an unknown kind asks', () => {
  let seen = 0
  let lasting = 0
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
    if (kinds.includes('unknown') && rules.buy === 'do') lasting += 1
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
    if (!says('ask') && !kinds.includes('unknown') && !kinds.includes('code')) {
      expect(answer, at).toBe(table)
      continue
    }
    // While buying or deleting is on Never, a yes for something Score can't name could be a yes for that.
    const blind = kinds.includes('unknown') && [rules.buy, rules.delete].includes('never')
    const once = blind || kinds.some((kind) => ONCE.includes(kind) && hasRule(kind) && rules[kind] === 'ask') // prettier-ignore
    // Only a yes of the person lets it run, and never an earlier one where each is asked about by itself.
    if (answer.do === 'run') {
      expect([once, answer.by, answer.grantKey], at).toEqual([false, 'grant', KEY])
      expect(granted || (table.do === 'run' && table.by === 'grant'), at).toBe(true)
    }
    if (once) expect(answer.do, at).toBe(shown ? 'ask' : 'error')
    if (once && answer.do === 'ask') expect(answer.covers, at).toBe('once')
    if (blind && answer.do === 'ask') expect(answer.reason, at).toContain('doesn’t understand this action’s name') // prettier-ignore
  }
  expect(seen).toBe(TABLE.length * 11 * 12 * 9 * 4 * 2)
  expect(lasting).toBeGreaterThan(100)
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
      'Your rule for “Send mail or a message” is “Ask me”. Score doesn’t understand this action’s name, so it can’t tell whether your Never rule applies: “Buy something”. Your yes counts only this one time. why',
  })
})

/** What the gate decides about a command with these yeses, after words from outside or not. */
function shell(command: string, grants: string[] = [], outside = true) {
  const call: CheckedCall = { tool: 'shell', command, timeoutMs: 1000 }
  const facts = { browser: null, grants: new Set(grants), shown: { ok: true, text: 'x' } } as const
  return withRules(TABLE[0]!, call, PLACE, facts, {
    rules: DEFAULT_ACTION_RULES,
    ...sortCall(call, PLACE, { outside }),
  })
}
const keyOf = (decision: GateDecision) => (decision.do === 'ask' ? decision.grantKey : '')

test('NEW U5-1v: after words from outside a yes for the job stands for the program with what it is told to do', () => {
  expect(shell('npm test', [], false).do).toBe('run')
  const asked = shell('npm test -- --watch=false')
  expect(asked).toMatchObject({ do: 'ask', covers: { programs: ['npm test'] } })
  const key = keyOf(asked)
  for (const same of ['npm test', 'npm test 2>&1 | tail -5', 'cat a.txt && timeout 60 npm test'])
    expect([same, shell(same, [key])]).toMatchObject([same, { do: 'run', by: 'grant' }])
  for (const more of [
    ...['npm run build', 'npm install', 'npm test && python3 a.py', 'python3 a.py'],
    ...['npm test && git push', 'npm test && rm /etc/x', 'npm test; foo bar', 'PATH=./x npm test'],
  ])
    expect([more, shell(more, [key]).do]).toEqual([more, 'ask'])
  // Two programs that each have their yes need no third.
  expect(shell('npm test && python3 b.py -v', [key, keyOf(shell('python3 a.py'))]).do).toBe('run')
  const { grant } = cardText(
    { tool: 'shell', command: 'npm test', timeoutMs: 1000 },
    ...([PLACE, 'why', [], { programs: ['npm test'] }] as const),
  )
  expect(grant).toContain('Every command that runs “npm test” and nothing else that asks, in this job') // prettier-ignore
})

test('NEW U5-1t: a yes for a connector’s word Score doesn’t know counts one time while buying is on Never', () => {
  const act = (action: Extract<CheckedCall, { tool: 'browser' }>['action']): CheckedCall => ({
    ...{ tool: 'browser', desk: 'own', site: 's', action },
  })
  const place: Place = { sandbox: 'desk', network: true, folder: '' }
  const facts = {
    browser: { unavailable: null, home: 'docker', site: 's', opened: true, element: 'other' },
    ...{ grants: new Set<string>(), shown: { ok: true, text: 'x' } as const },
  } as const
  const judge = (call: CheckedCall, buy: ActionRule, at = place) =>
    withRules(TABLE[0]!, call, at, facts, {
      rules: { ...DEFAULT_ACTION_RULES, buy },
      ...sortCall(call, at, { outside: false }),
    })
  const click = (target: string) => act({ do: 'click', ref: '1', target })
  for (const button of [
    'Jetzt kostenpflichtig bestellen',
    'Acheter maintenant',
    'Comprar ahora',
    '立即购买',
    '注文を確定する',
    'Beli Sekarang',
    'Buy now',
  ])
    // prettier-ignore
    expect([button, judge(click(`button “${button}”`), 'never').do]).toEqual([button, 'block'])
  // A yes for the site covers its other clicks, or every link would ask again.
  const type = (enter: boolean) =>
    act({ do: 'type', ref: '1', target: 'textbox “Name”', text: 'x', enter, replaces: false })
  for (const call of [
    click('link “Weiter”'),
    type(false),
    type(true),
    act({ do: 'key', key: 'Enter' }),
  ])
    // prettier-ignore
    expect(judge(call, 'never')).toMatchObject({ do: 'ask', covers: 'usual' })
  for (const name of ['enviar_correo', 'kaufen'])
    expect(judge({ ...CALL, name } as CheckedCall, 'never', PLACE)).toMatchObject({
      ...{ do: 'ask', covers: 'once' },
    })
})
