import { ACTION_NAMES, type ActionKind, type ActionRules } from '@score/contract'
import { NOT_SHOWN_TEXT } from '../tools/card.ts'
import { exactKey, grantKey, type GateDecision, type GateFacts } from '../tools/gate-rules.ts'
import type { CheckedCall, Place } from '../tools/types.ts'
import { HOLDS_ITSELF } from './kinds.ts'
import type { Kind } from './words.ts'

// What a rule of the person does to a call of the main agent. It comes after the table's own decision and only ever narrows it:
// what is refused stays refused and what asks goes on asking, whatever the rule. So no rule reaches further than a connector's
// level, a sandbox, a Never rule or a switch.

export const ONLY_YOU =
  'Moving money and changing passwords are only for the person. Tell them what there is to do, and they do it themselves.'
const named = (kinds: readonly ActionKind[]) =>
  kinds.map((kind) => `“${ACTION_NAMES[kind]}”`).join(', ')
const NOT_PLACED = 'Score can’t tell what kind of action this is, so it asks.'

/** A yes for the rest of the job is enough for these; each of the others is asked about by itself. */
const MAY_LAST: readonly Kind[] = ['read', 'draft', 'unknown']
const byDefinition = (kind: Kind): kind is ActionKind => kind !== 'money' && kind !== 'unknown'

export function withRules(
  decision: GateDecision,
  call: CheckedCall,
  place: Place,
  facts: Pick<GateFacts, 'grants' | 'shown' | 'browser'>,
  { rules, kinds }: { rules: ActionRules; kinds: readonly Kind[] },
): GateDecision {
  if (decision.do === 'block' || decision.do === 'error') return decision
  if (kinds.includes('money')) return { do: 'block', text: ONLY_YOU }
  const known = kinds.filter(byDefinition)
  const never = known.filter((kind) => rules[kind] === 'never')
  if (never.length)
    return {
      do: 'block',
      text: `The person's rule for ${named(never)} is Never. Don't try it another way. Say what you would have done, and leave it to them.`,
    }
  const asks = kinds
    .filter((kind) => !byDefinition(kind) || rules[kind] === 'ask')
    .filter((kind) => !(kind === 'give' && call.tool === 'own' && HOLDS_ITSELF.includes(call.name)))
  if (!asks.length) return decision
  const once = asks.some((kind) => !MAY_LAST.includes(kind))
  // It asks already, or the person said yes to it for this job after they set the rule: a new rule ends every such yes.
  if (!once && (decision.do === 'ask' || decision.by === 'grant')) return decision

  const exact = call.tool === 'shell'
  const key = exact ? exactKey(call, place) : grantKey(call, place, [], facts.browser?.home ?? null)
  if (!once && facts.grants.has(key)) return { do: 'run', by: 'grant', grantKey: key }
  if (!facts.shown.ok) return { do: 'error', text: NOT_SHOWN_TEXT[facts.shown.why] }
  const rule = asks.filter(byDefinition)
  const why = [
    ...(rule.length ? [`Your rule for ${named(rule)} is “Ask me”.`] : []),
    ...(asks.includes('unknown') ? [NOT_PLACED] : []),
    ...(decision.do === 'ask' ? [decision.reason] : []),
  ]
  return {
    do: 'ask',
    reason: why.join(' '),
    keys: decision.do === 'ask' ? decision.keys : [],
    grantKey: key,
    covers: once ? 'once' : exact ? 'this' : 'usual',
  }
}
