import { posix } from 'node:path'

// Which words of a command name code (RT.R3-11). What runs is what was copied or fetched and hashed, or a program of this
// computer under /usr: a word that makes an interpreter load anything else is refused, whatever way it is written in. What a
// program does with its own arguments, and what it opens by itself, isn't seen here: the page says so.

const COPY =
  'An agent could change it after your yes. Enter the folder it is in as “Folder with the program”, and name it as it is called inside: Score runs a copy.'
const outside = (word: string) => `Score doesn’t run ${word} from where it is. ${COPY}`
const unknown = (word: string, of: string) => `Score doesn’t know the option ${word} of ${of}.`

/** Its own full name, with nothing in it that leads back out. */
const inSystem = (path: string) => path.startsWith('/usr/') && posix.normalize(path) === path
const climbs = (path: string) => path.split('/').includes('..')
const isAway = (path: string) => /^[/~]/.test(path) || climbs(path)

/** Null, or why this word can’t name code. Node reads some of them as addresses, so nothing that means something there. */
function codeWord(word: string, copied: boolean): string | null {
  if (/^node:[a-z/_]+$/.test(word)) return null
  if (word === '' || /[\\%?#:]/.test(word)) return outside(word || 'an empty name')
  if (inSystem(word)) return null
  return copied && !isAway(word) ? null : outside(word)
}

const NODE_CODE = /^--(?:require|import|loader|experimental-loader|env-file|env-file-if-exists)$/
const NODE_FLAG =
  /^--(?:no-(?:warnings|deprecation|addons|experimental-[a-z-]+)|enable-source-maps|experimental-(?:strip-types|transform-types|vm-modules|sqlite|wasm-modules|require-module|websocket|eventsource)|trace-(?:warnings|deprecation|uncaught|exit)|throw-deprecation|pending-deprecation|preserve-symlinks(?:-main)?|expose-gc|use-(?:system|openssl|bundled)-ca|use-env-proxy|permission|allow-(?:child-process|worker|addons|wasi|net)|jitless)$/
const NODE_VALUE =
  /^--(?:max-old-space-size|max-semi-space-size|stack-size|stack-trace-limit|title|unhandled-rejections|dns-result-order|disable-warning|max-http-header-size|conditions|allow-fs-read|allow-fs-write)$/

/** `script`: whether a file has to follow, as in a command, or none may, as in `NODE_OPTIONS`. */
function nodeWords(args: readonly string[], copied: boolean, script = true): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!
    if (word === '--' || !word.startsWith('-')) {
      const file = word === '--' ? args[at + 1] : word
      if (!script) return outside(word)
      if (file === undefined) break
      // Words of Node's own, that take the file after them.
      return file === 'inspect' || file === 'debug' ? unknown(file, 'node') : codeWord(file, copied)
    }
    const cut = word.startsWith('--') ? word.indexOf('=') : -1
    const name = (cut < 0 ? word : word.slice(0, cut)).replaceAll('_', '-')
    if (name === '-r' || NODE_CODE.test(name)) {
      const why = codeWord(cut < 0 ? (args[(at += 1)] ?? '') : word.slice(cut + 1), copied)
      if (why !== null) return why
    } else if (name === '-C') at += 1
    else if (NODE_VALUE.test(name)) {
      if (cut < 0) return `Write ${word} and its value as one word: ${word}=value.`
    } else if (cut >= 0 || !NODE_FLAG.test(name)) return unknown(name, 'node')
  }
  return script ? 'Name the program’s file after node.' : null
}

const PYTHON_X =
  /^(?:utf8(?:=[01])?|dev|importtime|faulthandler|tracemalloc(?:=\d+)?|no_debug_ranges|int_max_str_digits=\d+)$/
function pythonWords(args: readonly string[], copied: boolean): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!
    if (word === '--' || !word.startsWith('-')) {
      const file = word === '--' ? args[at + 1] : word
      if (file === undefined) break
      return codeWord(file, copied)
    }
    // Letters can stand together, and the value of the last one right behind it.
    if (word === '-' || word.startsWith('--')) return unknown(word, 'python3')
    let taken = false
    for (let n = 1; n < word.length && !taken; n += 1) {
      const letter = word[n]!
      if (letter === 'm' || letter === 'W' || letter === 'X') {
        const value = word.slice(n + 1) || (args[(at += 1)] ?? '')
        taken = true
        if (letter === 'm') return /^\w+(?:\.\w+)*$/.test(value) ? null : outside(value)
        if (letter === 'X' && !PYTHON_X.test(value)) return unknown(`-X ${value}`, 'python3')
      } else if (letter === 'c') return 'Put the program in a file, in a folder that Score copies.'
      else if (!/[bBdIOPqRsSuvx]/.test(letter)) return unknown(`-${letter}`, 'python3')
    }
  }
  return 'Name the program’s file after python3, or a module with -m.'
}

/** They start what their words name. */
const LAUNCHERS =
  /^(?:env|nice|ionice|nohup|timeout|xargs|setsid|stdbuf|sudo|doas|su|runuser|setpriv|busybox|toybox|chroot|unshare|nsenter|bwrap|systemd-run|flock|time|strace|ltrace|script|find|parallel|watch|taskset|chrt|prlimit|setarch|ld\.so|ld-linux.*|ssh|git|make|expect)$/
const OTHERS =
  /^(?:perl|ruby|php|lua|luajit|java|kotlin|scala|groovy|rscript|r|tclsh|wish|guile|racket|sbcl|[gmn]?awk|gjs|julia|octave|dotnet|mono|elixir|erl|escript|ocaml|swipl|gdb)[\d.]*$/i
/** Score doesn't know which of their words are code, so all are looked at. */
function otherWords(name: string, args: readonly string[], copied: boolean): string | null {
  const bad = args.find((word) => {
    if (!word.includes('/') && !word.includes('..')) return false
    const value = word.slice(word.lastIndexOf('=') + 1)
    return /^-|[\s,;"'()]/.test(value) || codeWord(value, copied) !== null
  })
  return bad === undefined
    ? null
    : `Score can’t tell which words of ${name} are code, so none may name a file elsewhere: ${bad}. ${COPY}`
}

const CODE_FILE = /\.(?:[cm]?[jt]sx?|py[cwz]?|pl|rb|php|lua|sh|jar|so|node|wasm)$/i
/** For any program: a file of code that isn't the copy's or the system's, by its ending. */
const codeFile = (args: readonly string[]): string | null => {
  for (const word of args) {
    const path = word.slice(word.lastIndexOf('=') + 1).replace(/^file:(?:\/\/)?/i, '')
    if (CODE_FILE.test(path) && isAway(path) && !inSystem(path)) return outside(path)
  }
  return null
}

/** Why a program with this name can't have these words, as a sentence; null: it can. */
export function codeProblem(name: string, args: readonly string[], copied: boolean): string | null {
  if (LAUNCHERS.test(name)) return `${name} starts another program. Name that one itself.`
  const own = /^node(?:js)?[\d.]*$/.test(name)
    ? nodeWords(args, copied)
    : /^(?:python|pypy)[\d.]*$/.test(name)
      ? pythonWords(args, copied)
      : OTHERS.test(name)
        ? otherWords(name, args, copied)
        : null
  return own ?? codeFile(args)
}

/** What the box sets itself (`box-start.ts`): a value of a person's would do nothing. */
const TAKEN =
  /^(?:PATH|HOME|TMPDIR|LANG|PYTHONPATH|PYTHONDONTWRITEBYTECODE|PYTHONNOUSERSITE|PYTHONSAFEPATH|NODE_USE_ENV_PROXY|(?:HTTPS?|NO)_PROXY)$/i
const LOADS =
  /^(?:LD_(?:PRELOAD|LIBRARY_PATH|AUDIT)|NODE_PATH|PYTHON(?:HOME|STARTUP|PYCACHEPREFIX|USERBASE|PLATLIBDIR|BREAKPOINT)|PERL5?(?:LIB|OPT|DB)|RUBY(?:LIB|OPT)|GEM_(?:HOME|PATH)|LUA_.*|CLASSPATH|(?:_|JDK_)JAVA_OPTIONS|JAVA_TOOL_OPTIONS|BASH_ENV|PHPRC|PHP_INI_SCAN_DIR)$/
/** The same for a variable. */
export function variableProblem(name: string, value: string): string | null {
  if (TAKEN.test(name)) return `Score sets ${name} itself.`
  if (LOADS.test(name))
    return `${name} makes a program load other code than you approve, so Score doesn’t pass it on.`
  if (name !== 'NODE_OPTIONS') return null
  // Its words, and no part of a value that may be a secret, are in the sentence.
  return nodeWords(value.split(/\s+/).filter(Boolean), false, false) === null
    ? null
    : 'NODE_OPTIONS holds something that Score doesn’t know or that loads other code. Leave that out.'
}
