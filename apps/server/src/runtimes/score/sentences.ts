import type { TurnErrorCode } from './types.ts'

const BUSY = 'The provider is too busy or is limiting requests. Try again in a few minutes.'

// The closed list of what a person reads when a turn ends early. A `Record` without a default: a new code without a sentence
// fails the typecheck, and a vendor's own words never take its place.
const SENTENCES: Record<TurnErrorCode, string> = {
  rate_limit: BUSY,
  overloaded: BUSY,
  network: "Score couldn't reach the provider.",
  timeout: 'The provider stopped answering.',
  incomplete: 'The reply was cut off before it ended.',
  model_unavailable: "The provider doesn't offer this model. Choose another on the agent's page.",
  context_full: 'This message is longer than the model can read.',
  auth: 'The provider refused the API key. Check it in Settings, Connections.',
  no_credit:
    'The provider says there is no credit left. Add credit there, then send your message again.',
  bad_request: "The provider didn't accept the request.",
  refused: 'The model declined to answer.',
  protocol: "The provider sent a reply that Score can't read.",
  redirected:
    "The provider's address points somewhere else, so Score stopped. Check the address in Settings, Connections.",
  output_limit: 'The reply reached its length limit and stops here.',
  turn_timeout: 'I stopped after 30 minutes. Send "continue" to keep going.',
  spend_cap:
    'This job reached its spending limit, so I stopped. Raise the limit and send your message again.',
  spend_unknown:
    "This job has a spending limit and the cost of an earlier model call isn't known, so I stopped.",
  no_key: 'This provider has no usable key. Add it in Settings, Connections.',
  provider_removed: "This agent's provider was removed. Choose another on the agent's page.",
  interrupted: 'Score restarted while I was answering.',
  step_limit: 'I stopped after 50 steps. Send "continue" to keep going.',
  not_allowed: "I stopped, because you didn't allow what I tried.",
}

export function sentenceOf(code: TurnErrorCode): string {
  return SENTENCES[code]
}
