import path from 'node:path'
import { redactKeys } from '../../redact-keys.ts'

// A coding program's own files can hold keys: a server's token in `.mcp.json`, a password in an allowed command. No list of patterns
// finds all of them, so it is the other way round (decision 241): settings and other files for programs may hold one unless
// every value in them is of a kind known to be harmless. Such a file goes along only with a tick of its own.

const NUMBERS = /^(?:\w{0,30}timeout\w{0,10}|cleanupPeriodDays|maxTurns)$/i
/** The name of a variable in place of its value, as Claude Code fills it in: only so, only in this file and only there. */
const VARIABLE = /^\$\{[A-Za-z_]\w{0,60}\}$/
const FILLED_IN = '.mcp.json'
const FILLED = new Set(['command', 'args', 'env', 'url', 'headers'])
const NAME = /^[$A-Za-z_][\w.-]{0,40}$/
/** Values that say how, and never who: only these, under exactly these names. */
const KNOWN: Readonly<Record<string, RegExp>> = {
  $schema: /^https:\/\/json\.schemastore\.org\/[a-z-]{1,40}\.json$/,
  type: /^(?:stdio|http|sse|command)$/,
  defaultMode: /^(?:default|acceptEdits|plan|auto|dontAsk|bypassPermissions)$/,
  model: /^(?:default|opus|sonnet|haiku|fable|opusplan)$/,
  effortLevel: /^(?:low|medium|high|xhigh|max)$/,
  model_reasoning_effort: /^(?:minimal|low|medium|high|xhigh)$/,
  approval_policy: /^(?:untrusted|on-request|on-failure|never)$/,
  sandbox_mode: /^(?:read-only|workspace-write|danger-full-access)$/,
  command: /^(?:npx|node|bunx|bun|deno|uvx|uv|python3?|docker)$/,
  args: /^(?:-y|--yes|run|@[a-z][a-z-]{0,40}\/[a-z][a-z-]{0,40}(?:@latest)?)$/,
  url: /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?(?:\/(?:mcp|sse)?)?$/,
}
const RULES = new Set(['allow', 'deny', 'ask'])
/** Words of commands that say nothing of anybody. */
const WORDS = new Set(
  'npm pnpm yarn npx bun node git make cargo go python python3 pytest ls cat rg grep find run test tests build lint format check typecheck install ci status diff log show add commit switch checkout branch fetch pull stash dev start * -- -m'.split(
    ' ',
  ),
)
/** `Read`, `mcp__docs__search`, `Bash(npm run test:*)`. */
function isPlainRule(rule: string): boolean {
  const [, words] = /^(?:Bash|Shell)\(([^()]{1,200})\)$/.exec(rule) ?? []
  if (words !== undefined) return words.replace(/:\*$/, '').split(' ').every((one) => WORDS.has(one)) // prettier-ignore
  return /^[A-Z][A-Za-z]{1,20}$|^mcp__[a-z_-]{1,60}$/.test(rule)
}

/** `filled`: a variable's name is filled in here. Null: nowhere in this file. */
function isHarmless(name: string, value: unknown, filled: boolean | null): boolean {
  if (typeof value === 'boolean' || value === null) return true
  if (typeof value === 'number') return NUMBERS.test(name)
  if (typeof value === 'string')
    return (
      value === '' ||
      (filled === true && VARIABLE.test(value)) ||
      (Object.hasOwn(KNOWN, name) && KNOWN[name]!.test(value)) ||
      (RULES.has(name) && isPlainRule(value))
    )
  if (Array.isArray(value)) return value.every((one) => isHarmless(name, one, filled))
  return Object.entries(value as object).every(
    ([key, one]) =>
      NAME.test(key) && isHarmless(key, one, filled === false ? FILLED.has(key) : filled),
  )
}

function isPlainJson(text: string, isFilled: boolean): boolean {
  try {
    const value: unknown = JSON.parse(text)
    // Of a name that stands there twice only the last value is read.
    const written = text.replace(/("(?:[^"\\]|\\.)*")|\s+/g, (_, words?: string) => words ?? '')
    return JSON.stringify(value) === written && isHarmless('', value, isFilled ? false : null)
  } catch {
    return false
  }
}
/** Tables and simple values, one in a line; whatever else TOML can say isn't read. */
const isPlainToml = (text: string): boolean =>
  text.split(/\r?\n/).every((line) => {
    if (/^\s*$/.test(line) || /^\[[a-z_]{1,40}(?:\.[a-z_]{1,40}){0,4}\]$/.test(line)) return true
    const [, name, value] = /^([a-z_]{1,40}) = (\S.{0,200})$/.exec(line) ?? []
    if (name === undefined || value === undefined) return false
    if (/^(?:true|false|\d{1,9})$/.test(value)) return isHarmless(name, JSON.parse(value), null)
    return /^"[^"\\]*"$/.test(value) && isHarmless(name, value.slice(1, -1), null)
  })

/** How the keys of well-known services begin. */
const BEGINS =
  /\b(?:glpat-|gh[a-z]_|github_pat_|xox[a-z]-|(?:sk|pk|rk)[_-]|npm_|hf_|AKIA|AIza)[\w-]{8}/
/** No name of a variable ("$API_KEY", in capitals as those are) and no "<your key>". */
const VALUE = /(?!\$\{?[A-Z_][A-Z0-9_]{0,60}\}?(?![\w$-])|<|\{\{|…|\.\.\.)[^\s"'`*|:=>]/.source
const SECRET =
  /(?:passwords?|passwd|passphrase|passcode|pwd|secrets?|tokens?|credentials?|authorization|\bpin|(?:api|access|private|\b|[_-])[ _-]?keys?)(?:[_-][\w-]{0,40}|\d{0,4})/
    .source
/**
 * In texts for people and agents only what looks like a key counts: a word for one with a value behind it in the same line or the
 * next field of a table, or a way of writing that is only used for keys. The word alone is a word.
 */
const IN_WORDS = [
  /:\/\/[^\s/@:]{0,200}:[^\s@/]{1,200}@/,
  /:\/\/[\w~.-]{16,200}@/,
  /\/(?:services|webhooks?)\/\w{2,40}\/[\w/-]{6}/,
  /\bbearer\s{1,5}[\w.~+/-]{8}/i,
  new RegExp(`\\b[\\w-]{0,40}(?i:${SECRET})["'\`*_) \\t]{0,5}[:=|]>?[ \\t"'\`*|]{0,8}${VALUE}`),
  new RegExp(
    `(?i:${SECRET})[ \\t]{1,3}(?:is|was)[ \\t]{1,3}["'\`*]{0,3}(?=[^\\s]{0,40}\\d)[^\\s]{4}`,
  ),
  new RegExp(`\\s--(?i:${SECRET})[ \\t]{1,5}["']?${VALUE}`),
  new RegExp(`\\s(?:-u|--user|--proxy-user)[ \\t=]{0,3}["']?[^\\s:"']{1,100}:${VALUE}`),
]

/** In doubt true. */
export function mayHoldKeys(name: string, text: string): boolean {
  if (redactKeys(text) !== text || BEGINS.test(text)) return true
  switch (path.extname(name).toLowerCase()) {
    case '.md':
      return IN_WORDS.some((one) => one.test(text))
    case '.json':
      return !isPlainJson(text, path.basename(name) === FILLED_IN)
    case '.toml':
      return !isPlainToml(text)
    default:
      return true
  }
}
