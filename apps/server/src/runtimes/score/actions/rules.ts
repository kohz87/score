import { ACTION_NAMES, type ActionKind, type ActionRules } from '@score/contract'
import { NOT_SHOWN_TEXT } from '../tools/card.ts'
import {
  exactKey,
  grantKey,
  programsKey,
  type GateDecision,
  type GateFacts,
} from '../tools/gate-rules.ts'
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
/** Then a yes for the job could buy or delete what the rule forbids. */
const NOT_UNDERSTOOD = (kinds: string) =>
  `Score doesn’t understand this action’s name, so it can’t tell whether your Never rule applies: ${kinds}. Your yes counts only this one time.`
const READ_OUTSIDE =
  'This chat holds words from outside, and this runs code of the project with a network.'

/** A yes for the rest of the job is enough for these; each of the others is asked about by itself. */
const MAY_LAST: readonly Kind[] = ['read', 'draft', 'unknown', 'code']
/** More of them say nothing on a card. */
const MAX_PROGRAMS = 4
const byDefinition = (kind: Kind): kind is ActionKind =>
  kind !== 'money' && kind !== 'unknown' && kind !== 'code'

export function withRules(
  decision: GateDecision,
  call: CheckedCall,
  place: Place,
  facts: Pick<GateFacts, 'grants' | 'shown' | 'browser'>,
  { rules, kinds, code = [] }: { rules: ActionRules; kinds: readonly Kind[]; code?: readonly string[] }, // prettier-ignore
): GateDecision {
  if (decision.do === 'block' || decision.do === 'error') return decision
  if (kinds.includes('money')) return { do: 'block', text: ONLY_YOU }
  const known = kinds.filter(byDefinition)
  const never = known.filter((kind) => rules[kind] === 'never')
  if (never.length)
    return {
      do: 'block',
      rule: true,
      text: `The person's rule for ${named(never)} is Never. Don't try it another way. Say what you would have done, and leave it to them.`,
    }
  const asks = kinds
    .filter((kind) => !byDefinition(kind) || rules[kind] === 'ask')
    .filter((kind) => !(kind === 'give' && call.tool === 'own' && HOLDS_ITSELF.includes(call.name)))
  if (!asks.length) return decision
  // Only a connector's tool has a name to understand. A yes for a site covers its other clicks, or every link would ask again; a
  // button that says it buys is `buy` itself, in the languages Score knows.
  const forbidden = (['buy', 'delete'] as const).filter((kind) => rules[kind] === 'never')
  const notUnderstood = call.tool === 'mcp' && asks.includes('unknown') && forbidden.length > 0
  const once = notUnderstood || asks.some((kind) => !MAY_LAST.includes(kind))
  // It asks already, or the person said yes to it for this job after they set the rule: a new rule ends every such yes.
  if (!once && (decision.do === 'ask' || decision.by === 'grant')) return decision

  const exact = call.tool === 'shell'
  // When only the project's own programs are the reason, a yes stands for these programs and not for one spelling of the command.
  const programs = asks.every((kind) => kind === 'code') && code.length > 0 && code.length <= MAX_PROGRAMS ? code : null // prettier-ignore
  const key = programs
    ? programsKey(programs, place)
    : exact
      ? exactKey(call, place)
      : grantKey(call, place, [], facts.browser?.home ?? null)
  if (!once && facts.grants.has(key)) return { do: 'run', by: 'grant', grantKey: key }
  const each = programs?.map((name) => programsKey([name], place)) ?? []
  if (!once && each.length > 0 && each.every((one) => facts.grants.has(one)))
    return { do: 'run', by: 'grant', grantKey: each[0]! }
  if (!facts.shown.ok) return { do: 'error', text: NOT_SHOWN_TEXT[facts.shown.why] }
  const rule = asks.filter(byDefinition)
  const why = [
    ...(rule.length ? [`Your rule for ${named(rule)} is “Ask me”.`] : []),
    ...(notUnderstood ? [NOT_UNDERSTOOD(named(forbidden))] : asks.includes('unknown') ? [NOT_PLACED] : []), // prettier-ignore
    ...(asks.includes('code') ? [READ_OUTSIDE] : []),
    ...(decision.do === 'ask' ? [decision.reason] : []),
  ]
  return {
    do: 'ask',
    reason: why.join(' '),
    keys: decision.do === 'ask' ? decision.keys : [],
    grantKey: key,
    covers: once ? 'once' : programs ? { programs } : exact ? 'this' : 'usual',
  }
}
