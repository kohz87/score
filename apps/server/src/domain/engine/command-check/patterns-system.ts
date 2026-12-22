// Adapted from tools/approval_detection.py of NousResearch/hermes-agent (MIT, Copyright (c) 2025 Nous Research).
import { inOrder, Next, type CheckText, type PatternRow } from './text.ts'

// Services, processes, databases, containers, packages, and text that is turned into commands. Matched on lower case.
// JavaScript's \w and \b know only ASCII, Python's all letters: next to ASCII names that can only give more matches.

const SHELLS = '(?:bash|sh|zsh|ksh|dash)'
const TO_SHELL = new RegExp(`\\|\\s*${SHELLS}\\b`, 'g')
const IS_SHELL = new RegExp(`^\\s*${SHELLS}\\b`)
const LETTER = '[\\p{L}\\p{N}_]'
const EMOJI = '\\u{1F000}-\\u{1FAFF}\\u2600-\\u27BF'
// Python writes the last range as \U000e0000-\U000e007f; JavaScript needs the flag `u` for it.
const INVISIBLE = new RegExp(
  `[\\u200b\\u200c\\u200e\\u200f\\u202a-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff\\u180e\\u{e0000}-\\u{e007f}]|(?<!\\ufe0f|[${EMOJI}])\\u200d|\\u200d(?![${EMOJI}])`,
  'u',
)

const follow =
  (...patterns: readonly RegExp[]) =>
  ({ low }: CheckText): boolean =>
    inOrder(low, ...patterns)

/** `docker … <word>`, with docker's own flags between. */
const after =
  (name: string, pattern: RegExp) =>
  (text: CheckText): boolean =>
    text.reaches(text.ending(name), (word) => pattern.test(word))

/** The same for a flag that needs a value: `-H tcp://…`, `--host=…`. */
const afterWithValue =
  (name: string, flags: string) =>
  (text: CheckText): boolean => {
    const flag = new RegExp(`^(?:${flags})(=*)(.?)`)
    return text.reaches(text.ending(name), (word, next) => {
      const found = flag.exec(word)
      return found !== null && (found[2] === '' ? next !== '' : found[1] !== '')
    })
  }

/** Hermes: `delete\s+from\b(?![^\n]*\bwhere\b)`. That look-ahead reads a line again for each `delete from` in it. */
function deletesAll({ low }: CheckText): boolean {
  // Python's \b: a letter of any language belongs to the word, so `éwhere` isn't `where`.
  const where = new Next(low, new RegExp(`(?<!${LETTER})where(?!${LETTER})`, 'gu'))
  const lineEnd = new Next(low, /\n/g)
  for (const { index, 0: found } of low.matchAll(/\bdelete\s+from\b/g)) {
    const from = index + found.length
    if (where.from(from) >= lineEnd.from(from)) return true
  }
  return false
}

/** `echo … | tr … | sh`: three neighbours in a pipe. */
function translated({ low }: CheckText): boolean {
  const parts = low.split('|')
  return parts.some(
    (part, at) =>
      IS_SHELL.test(part) &&
      /^\s*tr\b/.test(parts[at - 1] ?? '') &&
      /\becho\b/.test(parts[at - 2] ?? ''),
  )
}

/** `openssl … base64 … -d … | sh`: `openssl` anywhere before, the rest in the part right before the shell. */
function opensslDecoded({ low }: CheckText): boolean {
  let seen = false
  let decodes = false
  for (const part of low.split('|')) {
    if (decodes && IS_SHELL.test(part)) return true
    const from = seen ? 0 : part.search(/\bopenssl\b/)
    if (from < 0) continue
    seen = true
    decodes = inOrder(part.slice(from), /\b(?:base64|enc)\b/g, /\s-d\b/g)
  }
  return false
}

const killall = (passes: (word: string, next: string) => boolean) => (text: CheckText) =>
  text.flagAfter(text.ending('killall'), passes)

/** A package manager, its options, then the word. */
const uninstalls = (text: CheckText): boolean =>
  text.reaches(text.startsNamed('npm'), (word) =>
    /^(?:uninstall|unlink|remove|rm|r|un)\b/.test(word),
  ) ||
  text.reaches(text.startsNamed('pnpm'), (word) => /^(?:uninstall|remove|rm|un)\b/.test(word)) ||
  text.reaches(
    text.startsNamed('yarn'),
    (word, next) =>
      /^(?:uninstall|remove)\b/.test(word) ||
      (word === 'global' && /^(?:uninstall|remove)\b/.test(next)),
  ) ||
  text.reaches(text.startsNamed('pip', 'pip3'), (word) => /^uninstall\b/.test(word)) ||
  text.reaches(text.startsNamed('brew'), (word) => /^(?:uninstall|remove|rm)\b/.test(word))

const UNMANAGED_GATEWAY =
  "start gateway outside systemd (use 'systemctl --user restart hermes-gateway')"

export const SYSTEM_ROWS: readonly PatternRow[] = [
  { key: 'SQL DROP', needs: ['drop'], test: follow(/\bdrop\s+(?:table|database)\b/g) },
  { key: 'SQL DELETE without WHERE', needs: ['delete'], test: deletesAll },
  // Hermes: `\s+(TABLE)?\s*\w`, which can cut a run of spaces in two at every place. This says the same.
  { key: 'SQL TRUNCATE', needs: ['truncate'], test: follow(/\btruncate\s+[\p{L}\p{N}_]/gu) },
  {
    key: 'stop/restart system service',
    needs: ['systemctl'],
    test: (text) =>
      text
        .ending('systemctl')
        .some((at) =>
          /^(?:stop|restart|disable|mask)\b/.test(text.words[text.afterFlags(at + 1)] ?? ''),
        ),
  },
  { key: 'kill all processes', needs: ['kill'], test: follow(/\bkill\s+-9\s+-1\b/g) },
  { key: 'force kill processes', needs: ['pkill'], test: follow(/\bpkill\s+-9\b/g) },
  {
    key: 'force kill processes (killall -KILL)',
    needs: ['killall'],
    test: killall((word) => /^-(?:9|kill|sigkill)\b/.test(word)),
  },
  {
    key: 'force kill processes (killall -s KILL)',
    needs: ['killall'],
    test: killall((word, next) => word === '-s' && /^(?:kill|sigkill|9)\b/.test(next)),
  },
  {
    key: 'kill processes by regex (killall -r)',
    needs: ['killall'],
    test: killall((word) => /^-r\b/.test(word)),
  },
  {
    key: 'fork bomb',
    needs: [':'],
    test: follow(/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/g),
  },
  {
    key: 'pipe remote content to shell',
    needs: ['curl', 'wget'],
    test: follow(
      /\b(?:curl|wget)\b/g,
      new RegExp(`\\|\\s*(?:[/\\w]*/)?${SHELLS}(?=\\s|$|-c|[;&|)\`"'])`, 'g'),
    ),
  },
  {
    // Hermes: `<\s*<?\s*\(`, which can cut a run of spaces in two at every place.
    key: 'execute remote script via process substitution',
    needs: ['curl', 'wget'],
    test: follow(new RegExp(`\\b${SHELLS}\\s+<\\s*(?:<\\s*)?\\(\\s*(?:curl|wget)\\b`, 'g')),
  },
  {
    key: 'execute remote content via command substitution',
    needs: ['curl', 'wget'],
    test: follow(/(?:\beval\b|\bsource\b|\.)\s*(?:\$\(|`)\s*(?:curl|wget)\b/g),
  },
  {
    key: 'cloud metadata endpoint access (instance credentials)',
    needs: ['169.254.169.254', '100.100.100.200', 'metadata.google.internal', 'fd00:ec2::254'],
    test: follow(
      /(?<![\d.])(?:169\.254\.169\.254|100\.100\.100\.200)(?![\d.])|(?<![\w.-])metadata\.google\.internal(?![\w.-])|fd00:ec2::254/g,
    ),
  },
  {
    key: 'pipe decoded content to shell (possible command obfuscation)',
    needs: ['base64', 'base32', 'base16'],
    test: follow(/\b(?:base64|base32|base16)\s+(?:-d|--decode)\b/g, TO_SHELL),
  },
  {
    key: 'pipe xxd-decoded content to shell (possible command obfuscation)',
    needs: ['xxd'],
    test: follow(/\bxxd\s+-r\b/g, TO_SHELL),
  },
  {
    key: 'pipe tr-transformed output to shell (possible command obfuscation)',
    needs: ['tr'],
    test: translated,
  },
  {
    key: 'pipe openssl-decoded content to shell (possible command obfuscation)',
    needs: ['openssl'],
    test: opensslDecoded,
  },
  {
    key: 'invisible or bidirectional Unicode control character (possible obfuscation)',
    needs: [],
    test: ({ low }) => INVISIBLE.test(low),
  },
  {
    key: 'dynamic shell word may expand to arbitrary program execution flag',
    needs: ['--'],
    unquoted: true,
    test: ({ simple }) =>
      simple.some((command) =>
        inOrder(
          command,
          /\b(?:rg|sort|ag|man)\b/g,
          /(?<!\S)--(?:pre|hostname-bin|compress-program|pager|html)[{*?[]/g,
        ),
      ),
  },
  {
    key: 'stop/restart hermes gateway (kills running agents)',
    needs: ['gateway'],
    test: (text) =>
      text.reaches(
        text.ending('hermes'),
        (word, next) => word === 'gateway' && /^(?:stop|restart)\b/.test(next),
      ),
  },
  {
    key: 'hermes update (restarts gateway, kills running agents)',
    needs: ['hermes'],
    test: follow(/\bhermes\s+update\b/g),
  },
  {
    key: 'docker with remote daemon redirect (-H/--host)',
    needs: ['docker'],
    test: afterWithValue('docker', '-h|--host'),
  },
  {
    key: 'docker with daemon redirect (--context: alternate daemon)',
    needs: ['docker'],
    test: afterWithValue('docker', '-c|--context'),
  },
  {
    key: 'docker context use (switches default daemon for future commands)',
    needs: ['docker'],
    test: follow(/\bdocker\s+context\s+use\b/g),
  },
  {
    key: 'podman with remote daemon redirect (--url/--connection/--identity)',
    needs: ['podman'],
    test: afterWithValue('podman', '--url|--connection|--identity'),
  },
  {
    key: 'podman remote mode (-r/--remote: remote daemon)',
    needs: ['podman'],
    test: after('podman', /^(?:-r|--remote)\b/),
  },
  {
    key: 'docker/podman daemon redirect via environment (DOCKER_HOST/CONTAINER_HOST)',
    needs: ['docker_', 'container_'],
    test: follow(/\b(?:docker_host|docker_context|container_host|container_connection)=\S/g),
  },
  {
    key: 'docker compose restart/stop/kill/down (container lifecycle)',
    needs: ['compose'],
    test: (text) =>
      text.reaches(
        [
          ...text.ending('docker-compose'),
          ...text
            .ending('docker')
            .flatMap((at) => (text.words[at + 1] === 'compose' ? [at + 1] : [])),
        ].sort((a, b) => a - b),
        (word) => /^(?:restart|stop|kill|down)\b/.test(word),
      ),
  },
  {
    key: 'docker restart/stop/kill (container lifecycle)',
    needs: ['docker'],
    test: after('docker', /^(?:restart|stop|kill)\b/),
  },
  {
    key: UNMANAGED_GATEWAY,
    needs: ['gateway'],
    test: (text) =>
      inOrder(text.low, /gateway\s+run\b/g, /(?<!&)&[^\S\n]*(?:$|[;\n])|\bdisown\b|\bsetsid\b/g) ||
      inOrder(text.low, /\bnohup\b/g, /gateway\s+run\b/g),
  },
  {
    key: 'kill hermes/gateway process (self-termination)',
    needs: ['pkill', 'killall'],
    test: follow(/\b(?:pkill|killall)\b/g, /\b(?:hermes|gateway|cli\.py)\b/g),
  },
  {
    key: 'kill process via pgrep/pidof expansion (self-termination)',
    needs: ['kill'],
    test: follow(/\bkill\b/g, /\$\(\s*(?:pgrep|pidof)\b/g),
  },
  {
    key: 'kill process via backtick pgrep/pidof expansion (self-termination)',
    needs: ['kill'],
    test: follow(/\bkill\b/g, /`\s*(?:pgrep|pidof)\b/g),
  },
  {
    // Python: two look-aheads from \A, so the order doesn't count.
    key: 'stop/restart hermes launchd service (kills running agents)',
    needs: ['launchctl'],
    test: ({ low }) =>
      /\blaunchctl\s+(?:stop|kickstart|bootout|unload|kill|disable|remove)\b/.test(low) &&
      /\bhermes\b/.test(low),
  },
  {
    key: 'shell execution via heredoc',
    needs: ['<<'],
    test: follow(new RegExp(`\\b${SHELLS}\\s+<<`, 'g')),
  },
  {
    key: 'chmod +x followed by immediate execution',
    needs: ['chmod'],
    test: follow(/\bchmod\s+\+x\b/g, /[;&|]\s*\.\//g),
  },
  {
    key: 'sudo with privilege flag (stdin/askpass/shell/list)',
    needs: ['sudo'],
    test: ({ simple }) =>
      simple.some((command) =>
        inOrder(command, /\bsudo\b/g, /\s(?:-s\b|--st[a-z]*\b|-a\b|--a[a-z]*\b)/g),
      ),
  },
  {
    // Hermes: `-[a-z]*[sa][a-z]*\b`, which can cut a run of `s` at every place.
    key: 'sudo with combined-flag privilege escalation',
    needs: ['sudo'],
    test: ({ simple }) =>
      simple.some((command) => inOrder(command, /\bsudo\b/g, /\s-(?=[a-z]*[sa])[a-z]+\b/g)),
  },
  {
    key: 'package manager uninstall',
    needs: ['npm', 'yarn', 'pip', 'brew'],
    test: uninstalls,
  },
]
