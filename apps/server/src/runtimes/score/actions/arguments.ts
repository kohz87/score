import { deedsOfAddress } from './addresses.ts'
import { kindsOfText } from './statements.ts'
import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// One tool may do many things, and its arguments say which: `{ action: 'delete' }`, `{ http_method: 'POST' }`, `{ send: true }`.

const NAMES_IT = /^(?:actions?|operations?|ops?|commands?|cmd|verb)$/
const STATE = /^(?:status|state|visibility)$/
const STATES: Readonly<Record<string, Kind>> = {
  ...{ published: 'publish', public: 'publish', live: 'publish', sent: 'send' },
  ...{ deleted: 'delete', trashed: 'delete', cancelled: 'delete', canceled: 'delete' },
  ...{ paid: 'money', ordered: 'buy' },
}
/** A switch that is called like this does it. */
const SWITCH = /^(?:send|notify|publish|deploy|delete|remove|purge|trash|buy|purchase|pay)$/
const NO = /^(?:|none|no|false|off|never)$/i
const METHOD: Readonly<Record<string, readonly Kind[]>> = {
  ...{ get: [], head: [], options: [], delete: ['delete'] },
  ...{ post: ['unknown'], put: ['unknown'], patch: ['unknown'] },
}
/** What is carried somewhere: nothing that only reads has it. */
const BODY = /^(?:body|payload|data|form|json|content|files|attachments|upload)$/
const SECRET = /passw(?:or)?d|passwd|passphrase|passcode|userpass$/
/** Deeper than anybody nests them, and as deep as is still looked. */
const [DEEP, MAX_LEVELS] = [6, 100]

/** Whose arguments they are. */
export interface Named {
  words: readonly string[]
  /** Its name says that it only reads, so nothing here may say otherwise. */
  reads: boolean
}

const isSet = (value: unknown): boolean =>
  typeof value === 'object'
    ? value !== null && Object.keys(value).length > 0
    : (typeof value === 'number' && value !== 0) ||
      (typeof value === 'string' && !NO.test(value.trim()))

function kindsOfOne(key: string, value: unknown, tool: Named): readonly Kind[] {
  const words = wordsOf(key)
  const [first = '', last = ''] = [words[0], words.at(-1)]
  const together = words.join('')
  const kinds: Kind[] = []
  if (isSet(value) && typeof value !== 'object') {
    if (SECRET.test(together)) kinds.push('money')
    if (last === 'pin' && /^\d{3,12}$/.test(String(value).trim())) kinds.push('money')
  }
  if (tool.reads && isSet(value) && (BODY.test(last) || BODY.test(together))) kinds.push('unknown')
  // `$out` and `$merge` write what a pipeline of MongoDB found.
  if (key === '$out' || key === '$merge') kinds.push('unknown')
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    const isMethod = words.includes('method') || last === 'verb' || /method$/.test(together)
    if (isMethod && METHOD[text]) return [...kinds, ...METHOD[text]]
    if (NAMES_IT.test(last) || first === 'mutation' || together === 'method') {
      const said = kindsOfWords(wordsOf(value.slice(0, 200)))
      kinds.push(...(said.length > 0 ? said : (['unknown'] as const)))
    } else if (last === 'type') kinds.push(...(SWITCH.test(text) ? kindsOfWords([text]) : []))
    if (STATE.test(together) && STATES[text]) kinds.push(STATES[text])
    kinds.push(...(kindsOfText(tool.words, key, value) ?? []))
    if (tool.reads && /^\s*[a-z][\w+.-]*:\/\//i.test(value)) {
      const { kinds: deeds, asks } = deedsOfAddress(value.trim())
      if (deeds.length > 0) kinds.push(...(asks ? deeds : (['unknown'] as const)))
    }
  }
  // `{ publish: true }`, `{ sendUpdates: 'all' }`, `{ delete: ['a'] }`.
  if ((value === true || isSet(value)) && SWITCH.test(first) && !/^ids?$/.test(last))
    kinds.push(...kindsOfWords([first]))
  return kinds
}

/** What the arguments add to what the name says. What lies very deep is never sure. */
export function kindsOfArguments(value: unknown, tool: Named, level = 0, under = ''): Kind[] {
  if (typeof value !== 'object' || value === null) return []
  if (level > MAX_LEVELS) return ['unknown']
  const deep: Kind[] = level > DEEP ? ['unknown'] : []
  const kinds = Object.entries(value).flatMap(([key, item]) => {
    // What a list holds is said by the name of the list.
    const name = Array.isArray(value) ? under : key
    return [...kindsOfOne(name, item, tool), ...kindsOfArguments(item, tool, level + 1, name)]
  })
  return [...new Set([...deep, ...kinds])].filter((kind) => kind !== 'read')
}

/** `{ to, amount }`: what is sent there is money. */
export const hasAmount = (args: Record<string, unknown>): boolean =>
  Object.entries(args).some(
    ([key, value]) =>
      wordsOf(key).some((word) => /^(?:amount|currency)$/.test(word)) && isSet(value),
  )
