const credentialNames = [
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'accesskey',
  'privatekey',
  'clientsecret',
  'authorization',
  'cookie',
  'credential',
]
function credentialKey(key: string): boolean {
  const name = key.toLowerCase().replace(/[_\- ]/g, '')
  return (
    credentialNames.some((part) => name.includes(part)) ||
    ['awssecretaccesskey', 'awsaccesskeyid', 'xapikey'].includes(name)
  )
}

// Exact secrets Score itself holds (profile gateway keys): no pattern recognises an unlabeled random key, so every
// redaction also replaces these verbatim. Volatile (process memory only); registered when a key is read.
const knownSecrets = new Set<string>()
let revision = 0
/** Another number whenever what counts as a secret changed: for who remembers what it found. */
export const secretsRevision = (): number => revision
/**
 * Whether it holds a run of 16+ letters and digits with a digit in it: the random body of a key, never a hyphenated word.
 * Run by run: one pattern for both would read a long run without a digit again from each of its characters.
 */
export const hasKeyBody = (text: string): boolean =>
  text.match(/[A-Za-z0-9]{16,}/g)?.some((run) => /\d/.test(run)) ?? false

export function registerKnownSecret(secret: string): void {
  revision += 1
  if (secret.length >= 16) knownSecrets.add(secret)
}
/** For a secret that is worth nothing any more; a home that runs for months would otherwise look for each one it ever had. */
export function forgetKnownSecret(secret: string): void {
  revision += 1
  knownSecrets.delete(secret)
}
/**
 * Replaces the registered secrets; nobody else can read the set. All of them are found in the original text first: replaced
 * one after another, a secret inside a longer one, or overlapping it, would leave the rest of the other readable.
 */
export function withoutKnownSecrets(text: string): string {
  return withoutSpans(text, knownSpans(text))
}
/** The same, and for these too, in the same look at the original text. */
export function withoutSecrets(text: string, secrets: Iterable<string>): string {
  return withoutSpans(text, [...knownSpans(text), ...spansOf(text, secrets)])
}

/** Fewer characters than this at the end of a text say nothing about a secret, and would hide the ends of plain words. */
const CUT_SECRET = 4
/**
 * The same for a text that may stop in the middle of a secret: its first part, right at the end, goes too. Both are found in
 * the original text, so taking out the one never leaves a part of the other.
 */
export function withoutCutSecret(text: string): string {
  const found = knownSpans(text)
  for (const secret of knownSecrets)
    for (let size = Math.min(secret.length - 1, text.length); size >= CUT_SECRET; size--)
      if (text.endsWith(secret.slice(0, size))) {
        found.push([text.length - size, text.length])
        break
      }
  return withoutSpans(text, found)
}

/** Where the registered secrets are, in a text of whole lines that goes on. One begun at its end has no end yet. */
export function spansOfSecrets(lines: string): [number, number][] {
  const found = knownSpans(lines)
  for (const secret of knownSecrets) {
    if (!secret.includes('\n')) continue
    for (let size = Math.min(secret.length - 1, lines.length); size > 0; size--)
      if (lines.endsWith(secret.slice(0, size))) {
        found.push([lines.length - size, Infinity])
        break
      }
  }
  return found
}

const knownSpans = (text: string) => spansOf(text, knownSecrets)
function spansOf(text: string, secrets: Iterable<string>): [number, number][] {
  const found: [number, number][] = []
  for (const secret of secrets)
    if (secret !== '')
      for (let at = text.indexOf(secret); at >= 0; at = text.indexOf(secret, at + 1))
        found.push([at, at + secret.length])
  return found
}
function withoutSpans(text: string, found: [number, number][]): string {
  if (!found.length) return text
  found.sort((a, b) => a[0] - b[0])
  let result = ''
  let copied = 0
  for (const [start, end] of found) {
    if (start >= copied) result += `${text.slice(copied, start)}[redacted]`
    copied = Math.max(copied, end)
  }
  return result + text.slice(copied)
}

/** A place where files are, so that a value that merely begins with a slash, as a key can, isn't taken for a path. */
const PLACES = 'app|bin|etc|home|lib|mnt|opt|root|run|sbin|srv|tmp|usr|var|work|workspace'
const PATH = new RegExp(
  `^(["']?)(?:\\.{1,2}/|~/|/(?=(?:${PLACES})/)|/(?=[\\w./-]+\\.(?:sh|bash|py|js|mjs|cjs|ts|rb|pl|php)\\1$))[\\w.@%+-]+(?:/[\\w.@%+-]+)*/?\\1$`,
)
/**
 * Whether the value after a name such as `TOKEN` is the path of a file: `TOKEN=./x.sh; sh $TOKEN` has to show what runs
 * (R3-2k). Anything in it that could be the body of a key keeps it hidden.
 */
const isPath = (value: string): boolean =>
  PATH.test(value) && !hasKeyBody(value) && !/(?=[\w-]{16})[\w-]*\d/.test(value)

/** A name with its sign: up to four words, and `=` or `:`. */
const NAMED = /(?<![\w-])["']?([\w-]+(?: +[\w-]+){0,3})["']?\s*[=:]\s*/g
/** What stands after it: in quotes (with what is glued to them, as a shell reads it), in quotes inside a quoted text, or up to the next gap. */
const VALUE =
  /(?:\\"(?:[^"\\\r\n]|\\[^"])*\\"(?=["']?(?:[\s&,;}\]]|$))|"[^"\r\n]*"|'[^'\r\n]*')(?:[\\"']*[\w-]+)*|[^\s&,;}\]]+/y
const SIGN = /["']?\s*(?::|=(?![=>]))\s*/y
/** The value is itself the name of the next one: `secrets:`, and on the next line `password: …`. */
const ENDS_AS_NAME = /([\w-]+)["']?[=:]$/
const GAP = /\s*/y

/** A name, its sign and its value in one: what stands after any name is used up with it. */
const ASSIGNED =
  /(?<![\w-])(["']?([\w-]+(?: +[\w-]+){0,3})["']?\s*[=:]\s*)(?!\[redacted\])("[^"\r\n]*"|'[^'\r\n]*'|[^\s&,;}\]]+)/g
/** The word alone, with something long after it. */
const LONG = /(\b(?:key|token|secret|password)["']?(?:\s*[=:]\s*|\s+)["']?)[A-Za-z0-9_-]{32,}=*/gi
/** Without the quote that closes the text around it. */
const withoutEnd = (value: string): number =>
  value.length - Number(!/^["'\\]/.test(value) && /[^"']["']$/.test(value.slice(-2)))

/**
 * Takes out what stands after a name such as `API_KEY`. What any of these rules finds in the text goes. The first reads names and
 * values in turn, so in "Use this: API_KEY=…" it takes the name for the value (U5-2v). The second reads the names first and a
 * value only after such a name; when the value is itself the name of a key, what stands after it goes as well. Both read each
 * letter a fixed number of times.
 */
function withoutAssigned(text: string): string {
  const found: [number, number][] = []
  for (const { 1: prefix = '', 2: key = '', 3: value = '', index } of text.matchAll(ASSIGNED))
    if (credentialKey(key) && !isPath(value))
      found.push([index + prefix.length, index + prefix.length + withoutEnd(value)])

  for (const { 0: whole, 1: before = '', index } of text.matchAll(LONG))
    found.push([index + before.length, index + whole.length])

  const read = (pattern: RegExp, at: number) => {
    pattern.lastIndex = at
    return pattern.exec(text)
  }
  for (let named = read(NAMED, 0); named; named = read(NAMED, NAMED.lastIndex)) {
    if (!credentialKey(named[1]!)) continue
    let at = named.index + named[0].length
    for (let goesOn = true; goesOn;) {
      const value = text.startsWith('[redacted]', at) ? undefined : read(VALUE, at)?.[0]
      if (value === undefined || isPath(value)) break
      const last = ENDS_AS_NAME.exec(value.slice(-100))
      const isName = last !== null && credentialKey(last[1]!)
      const end = at + (isName ? value.length : withoutEnd(value))
      found.push([at, end])
      const next = read(isName ? GAP : SIGN, end)
      at = end + (next?.[0].length ?? 0)
      goesOn = next !== null
    }
    NAMED.lastIndex = at
  }
  return withoutSpans(text, found)
}

/** Scrub before cutting: a truncated secret must never become an unrecognizable prefix. */
export function redact(text: string): string {
  return (
    withoutAssigned(
      withoutKnownSecrets(text)
        // Score's MCP bearer tokens (scm_ + base64url): distinctive, so recognised bare and embedded, even when cut short.
        .replace(/(?<![A-Za-z0-9])scm_[A-Za-z0-9_-]{8,}/g, '[redacted]')
        // Orchestration capabilities (orc_ + base64url, 7.5): bearer authority for one lead attempt.
        .replace(/orc_[A-Za-z0-9_-]{8,}/g, '[redacted]')
        // Exchange capabilities (xtc_ + base64url, 11.1b): bearer authority for one agent turn.
        .replace(/xtc_[A-Za-z0-9_-]{8,}/g, '[redacted]')
        // One-time pairing links (/pair#<token>) work for whoever holds them: never let one reach a log or a page.
        .replace(/(\/pair#)[A-Za-z0-9_-]{16,}/g, '$1[redacted]')
        // URL query secrets and userinfo: the assignment pass below would otherwise swallow "https:" + the whole URL.
        .replace(
          /([?&;][\w.-]*?(?:token|ticket|key|secret|passw(?:or)?d|auth|sig|signature|credential|session|cookie)[\w.-]*=)[^&\s#"'<>]+/gi,
          '$1[redacted]',
        )
        .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, '$1[redacted]@')
        .replace(
          /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$)/g,
          '[redacted]',
        )
        // An END left after that has lost its BEGIN (a tail window cut through the key): what precedes it is key body.
        .replace(/^[\s\S]*?-----END (?:[A-Z]+ )?PRIVATE KEY-----/, '[redacted]')
        .replace(
          /(\bAuthorization\s*:\s*)(?:Basic|Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi,
          '$1[redacted]',
        )
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
        .replace(/\bsk-(?:or-)?[A-Za-z0-9_-]{8,}/g, '[redacted]')
        .replace(/\b(?:ghp_|github_pat_)[A-Za-z0-9_]{8,}/g, '[redacted]')
        // A key glued to text before it (`xsk-…`, `my_ghp_…`): with no boundary only full-length key shapes count. An sk-
        // key also needs a run of 16+ letters and digits holding a digit, which hyphenated words (`risk-assessment-…`) lack.
        .replace(/sk-[A-Za-z0-9_-]{32,}/g, (match) => (hasKeyBody(match) ? '[redacted]' : match))
        .replace(/ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}/g, '[redacted]'),
    )
      // AWS key ids with no word boundaries, so one glued to other text is still caught (EG.7: `xAKIA…`, `AKIA…_x`
      // leaked). Last, after the assignment passes: in `API_KEY_AKIA…=value` the name must still read as a credential
      // name when the value is judged (EG review).
      .replace(/(?:AKIA|ASIA)[A-Z0-9]{16}/g, '[redacted]')
      // Google and xAI keys (RT.R2-2), last for the same reason. `redact.py` has the same shapes.
      .replace(/AIza[A-Za-z0-9_-]{35}|xai-[A-Za-z0-9]{20,}/g, '[redacted]')
  )
}

export function redactBounded(text: string, bytes: number): string {
  const safe = redact(text)
  let result = ''
  let size = 0
  for (const char of safe) {
    size += Buffer.byteLength(char)
    if (size > bytes) break
    result += char
  }
  return result
}

export function redactValue(value: unknown, secrets: readonly string[] = []): unknown {
  if (typeof value === 'string') {
    return redact(withoutSecrets(value, secrets))
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, child]) => [
        redact(name),
        credentialKey(name) &&
        // Numbers, booleans and null can't carry a secret (keeps fields such as input_tokens).
        child !== null &&
        typeof child !== 'number' &&
        typeof child !== 'boolean'
          ? '[redacted]'
          : redactValue(child, secrets),
      ]),
    )
  }
  return value
}
