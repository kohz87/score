// Adapted from tools/approval_detection.py of NousResearch/hermes-agent (MIT, Copyright (c) 2025 Nous Research).
import { inOrder, Next, type CheckText, type PatternRow } from './text.ts'

// Deleting, overwriting and handing out files. Matched on lower case unless a row says so. JavaScript's \w and \b know only
// ASCII, Python's all letters: next to the ASCII names below that can only give more matches.

const HOME = '(?:~|\\$home|\\$\\{home\\})'
/** Python: `(?:/|$)`. Any end of the name counts, since the check also reads commands inside others. */
const SSH = `${HOME}/\\.ssh(?![\\w.-])`
const HERMES = `(?:${HOME}/\\.hermes/|(?:\\$hermes_home|\\$\\{hermes_home\\})/)`
const HERMES_ENV = `${HERMES}\\.env\\b`
const HERMES_FILES = `${HERMES}(?:\\.env|config\\.yaml)\\b`
const SHELL_START = `${HOME}/\\.(?:bashrc|zshrc|profile|bash_profile|zprofile)\\b`
const CREDENTIALS = `${HOME}/\\.(?:netrc|pgpass|npmrc|pypirc)\\b`
const SYSTEM = '(?:/etc/|/private/(?:etc|var|tmp|home)/)'
const PERSONAL = `(?:${SSH}|${SHELL_START}|${CREDENTIALS})`
const SENSITIVE = `(?:${SYSTEM}|/dev/sd|${HERMES_FILES}|${PERSONAL})`

/** The folders of a path. No character that ends a word, so that `>a>a>a` is read once. */
const FOLDERS = '(?:[^\\s"\'`<>;|&()]*/)?'
/**
 * Hermes: `\.env(?:\.[^/\s"'`]+)*` and an end. That group can take a run of dots in very many ways; `.env.` is enough here.
 * It also takes a folder such as `.env.d/`.
 */
const PROJECT = '(?:\\.env(?=[\\s;&|<>()"\'`.]|$)|config\\.yaml(?=[\\s;&|<>()"\'`]|$))'
/** The last word of its command. Hermes also takes a later `;` or `&&`; a pipe, a line's end and `)` end a command too. */
const LAST = '["\']?\\s*(?=$|[;&|\\n)])'

const SECRET_FILE = `(?:${SSH}|${HERMES_ENV}|${CREDENTIALS}|\\.env(?![\\w-])|${HOME}/\\.(?:aws/credentials|git-credentials|config/gh/hosts\\.yml|docker/config\\.json|kube/config)\\b|/etc/(?:shadow|passwd)\\b|\\bid_(?:rsa|ed25519|ecdsa|dsa)\\b)`
const SECRET_NAME = '\\$\\{?\\w*(?:key|token|secret|passwd|password|credential)'
/** Case counts: `-d`, `-F` and `-T` send, `-D`, `-f` and `-t` don't. */
const UPLOAD =
  '(?<!\\S)(?:-[a-zA-Z]*[dFT]|--data(?:-binary|-raw|-urlencode|-ascii)?|--form(?:-string)?|--upload-file|--json|--post-(?:data|file)|--body-(?:data|file))'

const every = (source: string): RegExp => new RegExp(source, 'g')
const COPY = /\b(?:cp|mv|install)\b/g
const SED = /\bsed\s+-[^\s]*?i/g
const SED_LONG = /\bsed\s+--in-place\b/g
const SCRIPT = /\b(?:perl|ruby)\b/g
const IN_PLACE = /\s-\S*?i\b/g
const TEE = /\btee\b/g

const follow =
  (...patterns: readonly RegExp[]) =>
  ({ low }: CheckText): boolean =>
    inOrder(low, ...patterns)

const RECURSIVE = /\s(?:-(?=[a-z]*r)[a-z]+\b|--recursive\b)/g
const ONLY_NAMES = /\s--(?:\s|$)/g

/** `rm build/ -rf`: a flag after the names, not past a quote, the command's end or ` -- `. */
function flagsLast({ low }: CheckText): boolean {
  return low.split(/[\n"';|&]+/).some((part) => {
    const flag = new Next(part, RECURSIVE)
    if (flag.from(0) === Infinity) return false
    const names = new Next(part, ONLY_NAMES)
    for (const { index, 0: found } of part.matchAll(/\brm(?=\s)/g)) {
      const from = index + found.length
      if (flag.from(from) < names.from(from)) return true
      if (flag.from(from) === Infinity) return false
    }
    return false
  })
}

/** The value of a flag that sends something: it names a secret file, or a variable that sounds like one. */
function sendsSecret({ flags }: CheckText): boolean {
  const file = new Next(flags, new RegExp(SECRET_FILE, 'gi'))
  const name = new Next(flags, new RegExp(SECRET_NAME, 'gi'))
  const ends = {
    '"': new Next(flags, /"/g),
    "'": new Next(flags, /'/g),
    ')': new Next(flags, /\)/g),
    ' ': new Next(flags, /\s/g),
  }
  for (const { index, 0: found } of flags.matchAll(every(`${UPLOAD}(?:[\\s=]+|(?=[@"'$]))`))) {
    const from = index + found.length
    const word = ends[' '].from(from)
    const first = flags[from]
    const stop = (end: keyof typeof ends, skip: number): number =>
      Math.max(word, ends[end].from(from + skip))
    const fileEnd =
      first === '"' || first === "'"
        ? stop(first, 1)
        : flags.startsWith('$(', from)
          ? stop(')', 2)
          : word
    // The shell puts no variable into single quotes.
    const nameEnd = first === '"' ? fileEnd : word
    if (file.from(from) < fileEnd || name.from(from) < nameEnd) return true
  }
  return false
}

/** `cat ~/.netrc | curl -d @- …`: a secret file in one part of a pipe, an upload in the next. */
function pipesSecret({ flags }: CheckText): boolean {
  const secret = new RegExp(SECRET_FILE, 'i')
  return flags.split(/[;&\n]+/).some((command) => {
    const parts = command.split('|')
    return parts.some(
      (part, at) =>
        at > 0 && inOrder(part, /\b(?:curl|wget)\b/g, every(UPLOAD)) && secret.test(parts[at - 1]!),
    )
  })
}

/** An unquoted `find … -del*` or `-{delete,print}`, which the shell may turn into `-delete` or `-exec`. */
function mayDelete(text: CheckText): boolean {
  const flag = new Next(
    text.low,
    // Hermes has `[^}\s]*` on both sides of the word; two look-aheads read the braces once each.
    /(?<!\S)-(?:\{(?=[^}\s]*\})(?=[^}\s]*(?:delete|exec))|(?:del(?:ete?)?|exec(?:dir)?)[*?[])/g,
  )
  const end = new Next(text.low, /[;|&\n]/g)
  return text.starts.some(
    ({ offset }) =>
      /^find\s/.test(text.low.slice(offset, offset + 5)) &&
      flag.from(offset + 4) < end.from(offset + 5),
  )
}

export const FILE_ROWS: readonly PatternRow[] = [
  {
    key: 'delete in root path',
    needs: ['rm'],
    test: (text) =>
      text.ending('rm').some((at) => text.words[text.afterFlags(at + 1)]?.startsWith('/')),
  },
  { key: 'recursive delete', needs: ['rm'], test: follow(/\brm\s+-\S*r/g) },
  { key: 'recursive delete (long flag)', needs: ['rm'], test: follow(/\brm\s+--recursive\b/g) },
  { key: 'recursive delete (flags after operands)', needs: ['rm'], test: flagsLast },
  {
    // Hermes: `[oa]\+[rwx]*w`, which misses `a+rwx`.
    key: 'world/other-writable permissions',
    needs: ['chmod'],
    test: (text) =>
      text
        .ending('chmod')
        .some((at) =>
          /^(?:777|666|[oa]\+(?=[rwx]*w)[rwx]+)\b/.test(text.words[text.afterFlags(at + 1)] ?? ''),
        ),
  },
  {
    key: 'recursive world/other-writable (long flag)',
    needs: ['chmod'],
    test: follow(/\bchmod\s+--recursive\b/g, /777|666|[oa]\+[rwx]*w/g),
  },
  {
    key: 'recursive chown to root',
    needs: ['chown'],
    test: follow(/\bchown\s+(?:-\S*)?r\s+root/g),
  },
  {
    key: 'recursive chown to root (long flag)',
    needs: ['chown'],
    test: follow(/\bchown\s+--recur[a-z]*\b/g, /root/g),
  },
  { key: 'format filesystem', needs: ['mkfs'], test: (text) => text.startsWith(/mkfs\b/y) },
  {
    key: 'disk copy',
    needs: ['if='],
    test: (text) => {
      const [first] = text.startsNamed('dd')
      return first !== undefined && text.low.includes('if=', text.offsetOf(first) + 1)
    },
  },
  { key: 'write to block device', needs: ['/dev/sd'], test: follow(/>\s*\/dev\/sd/g) },
  { key: 'overwrite system config', needs: ['>'], test: follow(every(`>\\s*${SYSTEM}`)) },
  { key: 'overwrite system file via tee', needs: ['tee'], test: follow(TEE, every(SENSITIVE)) },
  {
    key: 'overwrite system file via redirection',
    needs: ['>'],
    test: follow(every(`>\\s*["']?${SENSITIVE}`)),
  },
  {
    key: 'overwrite project env/config via tee',
    needs: ['tee'],
    test: follow(TEE, every(PROJECT)),
  },
  {
    key: 'overwrite project env/config via redirection',
    needs: ['>'],
    test: follow(every(`>\\s*["']?${FOLDERS}${PROJECT}`)),
  },
  { key: 'xargs with rm', needs: ['xargs'], test: follow(/\bxargs\s/g, /\brm\b/g) },
  {
    key: 'find -exec/-execdir rm',
    needs: ['-exec'],
    test: follow(/\bfind\b/g, /-exec(?:dir)?\s+(?:\/\S*\/)?rm\b/g),
  },
  {
    key: 'find dynamic shell word may expand to destructive flag',
    needs: ['find'],
    unquoted: true,
    test: mayDelete,
  },
  { key: 'find -delete', needs: ['-delete'], test: follow(/\bfind\b/g, /-delete\b/g) },
  {
    key: 'copy/move file into system config path',
    needs: ['cp', 'mv', 'install'],
    test: follow(COPY, every(`\\s${SYSTEM}`)),
  },
  {
    key: 'overwrite project env/config file',
    needs: ['.env', 'config.yaml'],
    test: follow(
      COPY,
      every(`\\s["']?${FOLDERS}(?:\\.env(?:\\.[^/\\s"'\`;&|()]+)?|config\\.yaml)${LAST}`),
    ),
  },
  {
    key: 'copy/move file into sensitive credential/SSH/shell-rc path',
    needs: ['cp', 'mv', 'install'],
    test: follow(COPY, every(`\\s["']?${SENSITIVE}[^\\s"']*?${LAST}`)),
  },
  {
    key: 'in-place edit of sensitive credential/SSH/shell-rc path',
    needs: ['sed'],
    test: follow(SED, every(PERSONAL)),
  },
  {
    key: 'in-place edit of sensitive credential/SSH/shell-rc path (long flag)',
    needs: ['sed'],
    test: follow(SED_LONG, every(PERSONAL)),
  },
  {
    key: 'in-place edit of sensitive credential/SSH/shell-rc path (perl/ruby)',
    needs: ['perl', 'ruby'],
    test: follow(SCRIPT, IN_PLACE, every(PERSONAL)),
  },
  {
    key: 'in-place edit of system config',
    needs: ['sed'],
    test: follow(SED, every(`\\s${SYSTEM}`)),
  },
  {
    key: 'in-place edit of system config (long flag)',
    needs: ['sed'],
    test: follow(SED_LONG, every(`\\s${SYSTEM}`)),
  },
  {
    key: 'in-place edit of Hermes config/env',
    needs: ['sed'],
    test: follow(SED, every(HERMES_FILES)),
  },
  {
    key: 'in-place edit of Hermes config/env (long flag)',
    needs: ['sed'],
    test: follow(SED_LONG, every(HERMES_FILES)),
  },
  {
    key: 'in-place edit of Hermes config/env (perl/ruby)',
    needs: ['perl', 'ruby'],
    test: follow(SCRIPT, IN_PLACE, every(HERMES_FILES)),
  },
  {
    key: 'upload a secret or credential file via curl/wget (possible exfiltration)',
    needs: ['-'],
    test: sendsSecret,
  },
  {
    key: 'pipe a credential file into a curl/wget upload (possible exfiltration)',
    needs: ['curl', 'wget'],
    test: pipesSecret,
  },
]
