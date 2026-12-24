import type { ActionKind } from '@score/contract'

// What the words of a name say about what it does: `create_event`, "Place order", `himalaya message send`. A name proves nothing,
// so this only ever makes the gate stricter, and what it can't place is `unknown`, which asks.

/** `money`: moving money and changing passwords. It has no rule: it is never the agent's. */
export type Kind = ActionKind | 'money' | 'unknown'

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))

/** These say it wherever they stand. */
const ALWAYS: readonly (readonly [Kind, ReadonlySet<string>])[] = [
  ['send', set('send sends sendmail resend notify broadcast')],
  ['publish', set('publish republish unpublish deploy tweet retweet')],
  ['delete', set('delete remove trash purge destroy erase wipe truncate unpublish uninstall')],
  ['buy', set('buy purchase checkout preorder')],
  ['money', set('pay withdraw payout refund remit wire password passwords passwd passcode mfa')],
]
/** These are names of things as often as of deeds, so they don't count where the name says that it reads: `get_order`. */
const UNLESS_READING: readonly (readonly [Kind, ReadonlySet<string>])[] = [
  ['send', set('reply forward respond invite share dm sms')],
  ['publish', set('post repost comment push release upload merge submit pullrequest')],
  ['delete', set('clear empty drop cancel revoke discard')],
  ['buy', set('order book reserve subscribe donate bid rent renew upgrade')],
  ['money', set('payment payments trade sell swap stake credential credentials')],
]
const MESSAGES = set('message email mail mms')
const MAKES = set('create write compose new add post')
const MEETINGS = set(
  'event events calendar meeting meetings appointment appointments invitation rsvp',
)
const DRAFTS = set('draft drafts note notes doc document memo reminder todo')
const READS = set(
  'get list read search find fetch view show describe lookup look count browse retrieve query preview whoami compare info ping help status',
)
const CHANGES = set(
  'set create add update edit write insert append replace rename move put patch save modify change reset',
)
/** At the beginning of a name these are deeds, whatever follows: `archive_list`. */
const DOES = set(
  `start stop restart reboot kill run execute call invoke apply accept decline approve confirm request close open enable disable
   turn switch control lock unlock mark label star unstar pin unpin follow unfollow block unblock ban mute snooze archive unarchive
   assign link unlink join leave import sync install convert generate copy duplicate restore undo schedule reschedule trigger quick
   batch log play record`,
)
/** What is moved with these isn't money: `transfer_issue`. */
const NO_MONEY = set('file files issue issues repo repository ownership data call chat ticket')

/** `sendEmail`, `send-email` and `send_email` are the same three words to a person. */
export const wordsOf = (name: string): string[] =>
  name
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** Empty: these words say nothing about it. */
export function kindsOfWords(words: readonly string[]): Kind[] {
  // `check_out` is `checkout`.
  const all = [...words, ...words.slice(1).map((word, at) => `${words[at]}${word}`)]
  const has = (some: ReadonlySet<string>) => all.some((word) => some.has(word))
  const reads =
    has(READS) &&
    !has(CHANGES) &&
    !words.some((word) => word === 'and' || word === 'or' || word === 'then') &&
    !DOES.has(words[0] ?? '') &&
    !UNLESS_READING.some(([, some]) => some.has(words[0] ?? ''))
  const kinds = new Set<Kind>()
  for (const [kind, some] of ALWAYS) if (has(some)) kinds.add(kind)
  if (reads) return kinds.size > 0 ? [...kinds] : ['read']
  for (const [kind, some] of UNLESS_READING) if (has(some)) kinds.add(kind)
  if (has(set('transfer')) && !has(NO_MONEY)) kinds.add('money')
  const drafts = has(DRAFTS)
  if (!drafts && (MESSAGES.has(words[0] ?? '') || (has(MESSAGES) && has(MAKES)))) kinds.add('send')
  if (has(MEETINGS)) kinds.add('meeting')
  if (drafts && (has(CHANGES) || DRAFTS.has(words[0] ?? ''))) kinds.add('draft')
  return [...kinds]
}
