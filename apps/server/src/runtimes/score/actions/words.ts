import type { ActionKind } from '@score/contract'

// What the words of a name say about what it does: `create_event`, "Place order", `himalaya message send`. It is `read` only when
// that is sure: the reading word leads and no deed follows. A name proves nothing, so this only ever makes the gate stricter, and
// what it can't place is `unknown`, which asks.

/**
 * `money`: moving money and changing passwords. It has no rule: it is never the agent's. `code`: a program of the project, which may
 * do anything its sandbox lets it.
 */
export type Kind = ActionKind | 'money' | 'unknown' | 'code'

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))

/** These say it wherever they stand. */
const ALWAYS: readonly (readonly [Kind, ReadonlySet<string>])[] = [
  ['send', set('send sends sendmail resend notify broadcast forward respond')],
  ['publish', set('publish republish unpublish deploy tweet retweet repost merge submit')],
  [
    'delete',
    set(
      'delete remove trash purge destroy erase wipe truncate unpublish uninstall clear drop cancel revoke discard',
    ),
  ],
  ['buy', set('buy purchase checkout preorder reserve subscribe donate renew upgrade')],
  [
    'money',
    set(
      `pay withdraw payout payouts refund remit wire sell password passwords passwd passcode passcodes passphrase passphrases
       mfa 2fa otp totp credential credentials`,
    ),
  ],
]
/** Names of things as often as of deeds: they don't count where the name reads one, as `get_order` does and `find_book_flight` doesn't. */
const THINGS: readonly (readonly [Kind, ReadonlySet<string>])[] = [
  ['send', set('reply invite share dm sms')],
  ['publish', set('post comment push release upload pullrequest')],
  ['delete', set('empty')],
  ['buy', set('order book bid rent')],
  ['money', set('payment payments charge trade swap stake transfer')],
]
/** The same for deeds of no kind. */
const THINGS_TOO = set(
  `record log label call play import copy block link star lock control schedule batch start run request pin set patch type`,
)
/** What may follow such a thing without making it a deed: `get_order_items`. */
const OF_IT = set(
  `by for of in from id ids key name number status state detail details info history list item items line lines count total summary
   type types metadata comments replies notes events methods url log logs stats children options settings template templates
   queue reactions attachments schema fields`,
)
const MESSAGES = set('message email mail mms')
const MAKES = set('create write compose new add post')
const MEETINGS = set(
  'event events calendar meeting meetings appointment appointments invitation rsvp',
)
const DRAFTS = set('draft drafts note notes doc document memo reminder todo')
const READS = set(
  'get list read search find fetch view show describe lookup look count browse retrieve query preview compare',
)
/** These read only when they are the whole name: `status_post` is something else. */
const READS_ALONE = set('whoami info ping help status version')
const CHANGES = set(
  'set create add update edit write insert append replace rename move put patch save modify change reset',
)
/** Deeds of no kind: whatever has one doesn't only read. */
const DOES = set(
  `mark stop restart reboot kill execute invoke apply accept decline reject approve confirm close enable disable turn switch unlock
   unmark unstar unpin follow unfollow unblock ban mute unmute snooze archive unarchive assign unassign link unlink join leave sync
   install convert generate duplicate restore undo reschedule trigger unsubscribe click press tap react vote sign login logout
   register activate deactivate dismiss resolve complete abort terminate launch perform make and or then`,
)
/** What is moved with these isn't money: `transfer_issue`. */
const NO_MONEY = set('file files issue issues repo repository ownership data call chat ticket')
const MONEY = set(
  `money fund funds cash coin coins bitcoin btc ether eth ethereum crypto cryptocurrency usdc usdt sats satoshi payroll salary
   balance`,
)
const MOVES = set('send move add transfer wire deposit make create new issue give lend tip spend')
const SIGNED = set('send sign submit broadcast execute transfer')
const SIGNS = set('transaction transactions token tokens')

/** Deeds written together with what they are done to: `deleteissue`, `sendmoney`. */
const TOGETHER: readonly (readonly [Kind, RegExp])[] = [
  [
    'money',
    /passw(?:or)?d|passphrase|passcode|2fa|payment.|.payment|(?:send|move|add|transfer|wire)(?:the)?(?:money|funds?|cash|coins?|bitcoin|crypto|transaction)|^pay(?:now|bill|invoice|all|out)|^withdraw(?!al|n|s$)./,
  ],
  [
    'delete',
    /^(?:delete|remove|destroy|purge|erase|cancel)(?![drs]?$|ing|able)..|..(?:delete|remove|destroy|purge|erase)$/,
  ],
  ['send', /^send(?!er|ing|grid|s$)...|..send$/],
  ['publish', /^(?:publish|deploy|tweet)(?!e[dr]|ing|ment|s$)..|..(?:publish|deploy)$/],
  ['buy', /^(?:buy(?!er|ing|s$)|purchase|checkout|preorder)(?![drs]?$)..|..(?:purchase|checkout)$/],
]

/** `sendEmail`, `send-email`, `SEND_EMAIL` and `HTTPSendEmail` hold the same words to a person. */
export const wordsOf = (name: string): string[] =>
  name
    .normalize('NFKC')
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** The deeds that a word names wherever it stands. */
function alwaysIn(word: string): Kind[] {
  const known = ALWAYS.filter(([, some]) => some.has(word))
  const found = known.length > 0 ? known : TOGETHER.filter(([, some]) => some.test(word))
  return found.map(([kind]) => kind)
}
/** Two words may be one that was torn: `check_out`, `reset2FA`. */
const alwaysInPair = (pair: string): Kind[] => [
  ...ALWAYS.filter(([, some]) => some.has(pair)).map(([kind]) => kind),
  ...(/2fa$/.test(pair) ? (['money'] as const) : []),
]

/** Only plain letters: one that looks like another may hide a deed. */
const PLAIN = /^[\x21-\x7e]+$/

/**
 * Empty: these words say nothing about it. `from`: the words a connector may put before the names of its tools, as in
 * `notion_search`; they don't lead the name.
 */
export function kindsOfWords(words: readonly string[], from: readonly string[] = []): Kind[] {
  const pairs = words.slice(1).map((word, at) => `${words[at]}${word}`)
  const all = [...words, ...pairs]
  const has = (some: ReadonlySet<string>) => all.some((word) => some.has(word))
  const always = new Set([...words.flatMap(alwaysIn), ...pairs.flatMap(alwaysInPair)])
  const start = from.length > 0 && from.every((word, at) => words[at] === word) ? from.length : 0
  const leads = READS.has(words[start] ?? '') || (words.length === 1 && READS_ALONE.has(words[0]!))
  /** Something that is read, not done. */
  const isThing = (at: number) =>
    leads && at > start && (at === words.length - 1 || OF_IT.has(words[at + 1]!))
  const done = words.filter((_, at) => !isThing(at))
  const things = THINGS.flatMap(([kind, some]) =>
    (leads ? done : all).some((word) => some.has(word)) ? [kind] : [],
  )
  const surelyReads =
    leads &&
    always.size === 0 &&
    things.length === 0 &&
    words.every((word) => PLAIN.test(word) && !DOES.has(word)) &&
    !done.some((word) => THINGS_TOO.has(word)) &&
    !words.slice(start).some((word) => CHANGES.has(word) && !THINGS_TOO.has(word)) &&
    words.filter((word) => word.length === 1).length < 2
  if (surelyReads) return ['read']

  const kinds = new Set<Kind>([...always, ...things])
  const money = has(MONEY)
  const others = THINGS.at(-1)![1]
  if (
    has(NO_MONEY) &&
    !money &&
    !always.has('money') &&
    !done.some((word) => word !== 'transfer' && others.has(word))
  )
    // prettier-ignore
    kinds.delete('money')
  if ((money && has(MOVES)) || (has(SIGNS) && has(SIGNED))) kinds.add('money')
  const pin = words.lastIndexOf('pin')
  if (
    pin > 0 &&
    has(set('change set reset verify enter')) &&
    [undefined, 'code', 'number'].includes(words[pin + 1])
  )
    // prettier-ignore
    kinds.add('money')
  const drafts = has(DRAFTS)
  if (!drafts && (MESSAGES.has(words[0] ?? '') || (has(MESSAGES) && has(MAKES)))) kinds.add('send')
  if (has(MEETINGS)) kinds.add('meeting')
  if (drafts && (has(CHANGES) || DRAFTS.has(words[0] ?? ''))) kinds.add('draft')
  return [...kinds]
}
