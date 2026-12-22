import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Records one real reply as a test fixture. For the owner only: it needs a key, uses the network and costs a little. No test
// and no coding agent runs it; the tests only use `cleanBody`.
//
//   node scripts/record-provider-fixture.mjs <kind> <base address> <model> <name of the key's variable> <case>
//
// It sends one fixed prompt and writes `apps/server/test/fixtures/providers/<kind>/recorded-<case>.sse` (`.json` for an error
// answer) without headers, ids and account fields. Read the file before committing it.

const PROMPT = 'Say good morning in one short sentence.'
const MAX_TOKENS = 1024
const REMOVED = 'removed'

const REQUESTS = {
  anthropic: (model, key) => ({
    path: '/messages',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: {
      model,
      max_tokens: MAX_TOKENS,
      stream: true,
      messages: [{ role: 'user', content: PROMPT }],
    },
  }),
  google: (model, key) => ({
    path: `/models/${model}:streamGenerateContent?alt=sse`,
    headers: { 'x-goog-api-key': key },
    body: {
      contents: [{ role: 'user', parts: [{ text: PROMPT }] }],
      generationConfig: { maxOutputTokens: MAX_TOKENS },
    },
  }),
  openai: (model, key) => ({
    path: '/responses',
    headers: { authorization: `Bearer ${key}` },
    body: { model, max_output_tokens: MAX_TOKENS, stream: true, store: false, input: PROMPT },
  }),
  'openai-compatible': (model, key) => ({
    path: '/chat/completions',
    headers: { authorization: `Bearer ${key}` },
    body: {
      model,
      max_tokens: MAX_TOKENS,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: PROMPT }],
    },
  }),
}

/** An id says which request or account it was, but events also refer to each other by it: each one gets a number. */
const ID = /^id$|_id$|[a-z]Id$/
const ACCOUNT =
  /^(?:user|email|organization|org|account|project|owner|workspace|safety_identifier|prompt_cache_key|system_fingerprint|metadata)(?:_?name)?$/i
const OPAQUE = /signature|encrypted|obfuscation/i
const TIME = /^created(?:_at)?$|^completed_at$|^createTime$/
/** What a vendor writes into its sentences: ids with a prefix, addresses of people, keys. */
const IN_TEXT =
  /\b(?:org|proj|user|acct|req|key|sk|xai|gsk)[-_][A-Za-z0-9_*-]{6,}|AIza[A-Za-z0-9_*-]{20,}|[\w.+-]+@[\w-]+\.[\w.-]+/g

/**
 * A recorded body without ids, account fields and times. Throws when a part can't be read, or when the key is in it:
 * better no fixture than one that wasn't cleaned.
 */
export function cleanBody(body, key) {
  if (key && body.includes(key)) throw new Error('The key is in the body: nothing was written')
  const ids = new Map()
  const clean = (value, name = '') => {
    if (Array.isArray(value)) return value.map((entry) => clean(entry, name))
    if (typeof value === 'object' && value !== null)
      return Object.fromEntries(
        Object.entries(value)
          .filter(([field]) => !ACCOUNT.test(field))
          .map(([field, entry]) => [field, clean(entry, field)]),
      )
    if (TIME.test(name)) return typeof value === 'number' ? 1700000000 : REMOVED
    if (typeof value !== 'string') return value
    if (OPAQUE.test(name)) return REMOVED
    if (ID.test(name)) {
      if (!ids.has(value)) ids.set(value, `id-${ids.size + 1}`)
      return ids.get(value)
    }
    return value.replace(IN_TEXT, REMOVED)
  }
  const text = body.trimStart()
  const isJson = text.startsWith('{') || text.startsWith('[')
  return isJson
    ? `${JSON.stringify(clean(JSON.parse(text)), null, 2)}\n`
    : body
        .split(/\r\n|\n|\r/)
        .map((line) => {
          // A comment or an event id is no part of the reply.
          if (line.startsWith(':') || /^id(?::|$)/.test(line)) return null
          const data = /^data: ?(.*)$/.exec(line)?.[1]
          if (data === undefined || data === '[DONE]') return line
          return `data: ${JSON.stringify(clean(JSON.parse(data)))}`
        })
        .filter((line) => line !== null)
        .join('\n')
}

async function main([kind, address, model, variable, name]) {
  const request = Object.hasOwn(REQUESTS, kind ?? '') ? REQUESTS[kind] : null
  if (!request || !address || !model || !variable || !/^[a-z][a-z0-9-]*$/.test(name ?? ''))
    throw new Error(
      'Usage: record-provider-fixture.mjs <anthropic|google|openai|openai-compatible> <base address> <model> <key variable> <case>',
    )
  const key = process.env[variable]
  if (!key) throw new Error(`${variable} is not set`)
  const { path, headers, body } = request(model, key)
  const response = await fetch(`${address.replace(/\/+$/, '')}${path}`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  })
  const cleaned = cleanBody(await response.text(), key)
  const folder = fileURLToPath(new URL('../apps/server/test/fixtures/providers/', import.meta.url))
  const file = join(folder, kind, `recorded-${name}.${response.ok ? 'sse' : 'json'}`)
  if (existsSync(file)) throw new Error(`${file} exists already`)
  writeFileSync(file, cleaned)
  console.log(`Status ${response.status}. Wrote ${file}. Read it before you commit it.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    // Only the message: an error's cause can hold the request.
    console.error(error instanceof Error ? error.message : 'Failed')
    process.exitCode = 1
  })
