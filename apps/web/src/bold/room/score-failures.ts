import type { Message } from '@score/contract'

// How a turn of Score's own engine says that it ended without an answer (RT.R2-13). The server stores one of its closed list
// of sentences (runtimes/score/sentences.ts, finish.ts) as the reply's last text, and no code beside it, so the web knows
// them by their words. score-failures.test.ts reads the server's list, so a new or changed sentence fails there.

/** What the person can do besides Retry. */
export type Remedy = 'connections' | 'agent' | 'spend_unknown' | null

export const SCORE_FAILURES: Readonly<Record<string, Remedy>> = {
  'The provider is too busy or is limiting requests. Try again in a few minutes.': null,
  "Score couldn't reach the provider.": null,
  'The provider stopped answering.': null,
  'The reply was cut off before it ended.': null,
  "The provider doesn't offer this model. Choose another on the agent's page.": 'agent',
  'This message is longer than the model can read.': null,
  'The provider refused the API key. Check it in Settings, Connections.': 'connections',
  'The provider says there is no credit left. Add credit there, then send your message again.':
    null,
  "The provider didn't accept the request.": null,
  'The model declined to answer.': null,
  "The provider sent a reply that Score can't read.": null,
  "The provider's address points somewhere else, so Score stopped. Check the address in Settings, Connections.":
    'connections',
  'This job reached its spending limit, so I stopped. Raise the limit and send your message again.':
    null,
  "This job has a spending limit and the cost of an earlier model call isn't known, so I stopped.":
    'spend_unknown',
  'This provider has no usable key. Add it in Settings, Connections.': 'connections',
  "This agent's provider was removed. Choose another on the agent's page.": 'agent',
  'Score restarted while I was answering.': null,
  'Something went wrong in Score, so I stopped here. Try again.': null,
}
/** These end a reply that is an answer all the same, like "I ran out of steps". */
export const SCORE_ENDINGS: readonly string[] = [
  'The reply reached its length limit and stops here.',
  'I stopped after 30 minutes. Send "continue" to keep going.',
  'I stopped after 50 steps. Send "continue" to keep going.',
  "I stopped, because you didn't allow what I tried.",
]

/** The failure this reply ended with, or undefined: the sentence alone, or with the notices the server puts under it. */
export function scoreFailure(message: Message): { remedy: Remedy } | undefined {
  if (message.author.kind !== 'agent' || message.streaming) return undefined
  const last = message.parts.findLast((part) => part.kind === 'text')
  if (!last || last.kind !== 'text') return undefined
  const sentence = last.text.trim().split('\n\n', 1)[0]!
  return Object.hasOwn(SCORE_FAILURES, sentence) ? { remedy: SCORE_FAILURES[sentence]! } : undefined
}
