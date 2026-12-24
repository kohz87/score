import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// One tool may do many things, and its arguments say which: `{ action: 'delete' }`, `{ method: 'POST' }`, `{ send: true }`.

const NAMES_IT = /^(?:action|operation|op|command|cmd|method|verb)$/
const STATEMENT = /^(?:sql|query|statement|statements)$/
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
const MAX_LEVELS = 6

function kindsOfOne(key: string, value: unknown): readonly Kind[] {
  const name = key.toLowerCase()
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (name === 'method' && METHOD[text]) return METHOD[text]
    if (NAMES_IT.test(name)) {
      const said = kindsOfWords(wordsOf(value.slice(0, 200)))
      return said.length > 0 ? said : ['unknown']
    }
    if (STATE.test(name) && STATES[text]) return [STATES[text]]
    if (STATEMENT.test(name)) {
      if (/(?:^|;|\))\s*(?:delete|drop|truncate)\s/.test(text)) return ['delete']
      if (/(?:^|;|\))\s*(?:insert|update|alter|create|grant|merge|replace|call|exec)\b/.test(text))
        return ['unknown']
    }
  }
  // `{ publish: true }`, `{ sendUpdates: 'all' }`.
  const on = value === true || (typeof value === 'string' && !NO.test(value.trim()))
  const first = wordsOf(key)[0] ?? ''
  return on && SWITCH.test(first) ? kindsOfWords([first]) : []
}

/** What the arguments add to what the name says. Deeper than anybody nests them, nobody can tell. */
export function kindsOfArguments(value: unknown, level = 0): Kind[] {
  if (typeof value !== 'object' || value === null) return []
  if (level > MAX_LEVELS) return ['unknown']
  const kinds = Object.entries(value).flatMap(([key, item]) => [
    ...(Array.isArray(value) ? [] : kindsOfOne(key, item)),
    ...kindsOfArguments(item, level + 1),
  ])
  return [...new Set(kinds)].filter((kind) => kind !== 'read')
}
