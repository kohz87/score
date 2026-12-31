import { SHELLS } from './carriers.ts'
import { RIGHTS, STARTS_OTHERS, takesAnything } from './plain-programs.ts'
import { split, type Simple } from './split.ts'
import { decode, programOf } from './words.ts'

// Whether every name of a program in a command can be read, and none takes other rights (decision 274). The shell puts words
// together: `sud"o"`, `s{u,}do`, `s$@udo` are all sudo. So each word is spelled as the shell would, with a gap where only running
// it tells. Whoever writes the command may want it to take long: every text is read once, and all of it has one budget.

/** What the phone may show at all; a longer one isn't even read. */
export const MAX_SIGNS = 4_000
/** Signs read, all texts and words together: an ordinary command needs a few times its length. */
const MAX_STEPS = 40 * MAX_SIGNS
class Budget {
  private left = MAX_STEPS
  spend(steps: number): void {
    this.left -= steps + 1
    if (this.left < 0) throw new Error('More to read than a command that people write')
  }
}

/** What nobody can read here: outside quotes it may be several words, within them it is one. No command on a card holds these signs. */
const GAP = '\u{E000}'
const ONE = '\u{E002}'
/** The shell looks it up among the files: a star is any signs, `?` and `[…]` are one. */
const FILES = '\u{E001}'
const SIGN = '\u{E003}'
/** Only as the name of a program: `please` is an ordinary word too. */
const RIGHTS_BY_NAME = new Set(['ksu', 'please', 'super', 'calife'])
/** They take a text and work on it, unlike the others that start programs. */
const WORK_ON_TEXT = new Set('awk gawk mawk nawk sed gsed less more most pg split csplit dc bc openssl gpg uncompress nano'.split(' ')) // prettier-ignore
/** They hand their words to a program as they are: only a shell among them reads them again. */
const CONTAINERS = new Set('docker podman nerdctl buildah ctr crictl kubectl oc helm lxc lxc-attach incus distrobox toolbox flatpak'.split(' ')) // prettier-ignore
/** The shell's own words that run a text or keep it to be run. */
const RUN_TEXT = new Set(['eval', 'alias', 'trap', 'source', '.'])
const FETCHERS = new Set(['npm', 'pnpm', 'yarn', 'npx', 'bunx', 'pnpx', 'bun'])

/** From an opening bracket to behind the one that closes it, over quotes. */
function closing(text: string, from: number, quoted: boolean): number {
  const [open, close] = text[from] === '(' ? '()' : '{}'
  let depth = 0
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at]!
    if (sign === '\\') at += 1
    else if (sign === "'" && !quoted) at = Math.max(at, text.indexOf("'", at + 1))
    else if (sign === open) depth += 1
    else if (sign === close && (depth -= 1) === 0) return at + 1
  }
  return text.length
}
/** Where `$name`, `${…}`, `$(…)` or `…` in backticks ends; `from` when it is only a sign. */
function endOf(text: string, from: number, quoted: boolean): number {
  if (text[from] === '`') {
    let end = from + 1
    while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1
    return end + 1
  }
  if (text[from + 1] === '(') return closing(text, from + 1, false)
  if (text[from + 1] === '{') return closing(text, from + 1, quoted)
  const name = /\$(?:[A-Za-z_]\w*|[0-9@*#?$!-])/y
  name.lastIndex = from
  return from + (name.exec(text)?.[0].length ?? 0)
}
/** Behind the `]` of `[ab]`, `[!a]`, `[]a]` or `[[:alpha:]]`; 0: it isn't closed, so the bracket is only a sign. */
function listEnd(text: string, from: number): number {
  let at = from + (/[!^]/.test(text[from + 1] ?? '') ? 2 : 1)
  if (text[at] === ']') at += 1
  while (at < text.length) {
    const sign = text[at]!
    const next = text[at + 1] ?? ''
    if (sign === ']') return at + 1
    if (sign === '[' && /[:.=]/.test(next)) {
      // `[:alpha:]` and `[.hyphen.]` are short; further on nobody looks.
      const long = text.slice(at + 2, at + 24).indexOf(`${next}]`)
      at += long < 0 ? 1 : long + 4
    } else if (sign === '"' || sign === "'") {
      at = Math.max(at, text.indexOf(sign, at + 1)) + 1
    } else if (sign === '\\') at += 2
    else at = sign === '$' || sign === '`' ? Math.max(at + 1, endOf(text, at, false)) : at + 1
  }
  return 0
}
const wide = (text: string) =>
  text.replace(/\\U([0-9a-f]{1,8})/gi, (all, hex: string) =>
    all[1] === 'U' && parseInt(hex, 16) < 0x110000 ? String.fromCodePoint(parseInt(hex, 16)) : all,
  )
/** In quotes a bracket or a star is only that. */
const plain = (text: string) => text.replace(/[{},*?[\]]/g, '_')

interface Spelled {
  /** As the shell puts it together. */
  text: string
  /** What stands outside quotes, without what runs by itself. */
  open: string
  /** What stands for a variable that is empty: `${x:-…}`. */
  instead: string[]
}
function spell(raw: string, budget: Budget): Spelled {
  budget.spend(raw.length)
  const done: Spelled = { text: '', open: '', instead: [] }
  let quoted = false
  /** Open brackets of `@(a|b)`, `+(a)` and the like: one of these, or whatever else. */
  let choices = 0
  for (let at = 0; at < raw.length;) {
    const sign = raw[at]!
    const next = raw[at + 1] ?? ''
    const end = sign === '$' || sign === '`' ? endOf(raw, at, quoted) : at
    if (end > at) {
      const inner = raw.slice(at, end)
      // `"$@"` is as many words as there are.
      done.text += quoted && !inner.includes('@') ? ONE : GAP
      if (next === '{') done.instead.push(inner.slice(2, -1).replace(/^[!#]?\w*:?[-=+?]?/, ''))
      at = end
    } else if (sign === '"') {
      quoted = !quoted
      at += 1
    } else if (sign === '\\') {
      if (next !== '\n') done.text += quoted && !/[$`"\\]/.test(next) ? '_' : plain(next)
      if (!quoted && !isAscii(next)) done.open += next
      at += 2
    } else if (quoted) {
      done.text += plain(sign)
      at += 1
    } else if (sign === "'" || (sign === '$' && next === "'")) {
      const from = at + (sign === '$' ? 2 : 1)
      let stop = from
      while (stop < raw.length && raw[stop] !== "'")
        stop += sign === '$' && raw[stop] === '\\' ? 2 : 1
      const inner = raw.slice(from, stop)
      done.text += plain(sign === '$' ? decode(wide(inner)) : inner)
      at = stop + 1
    } else if ((sign === '<' || sign === '>') && next === '(') {
      done.text += GAP
      at = closing(raw, at + 1, false)
    } else if (next === '(' && /[@+?*!]/.test(sign)) {
      done.text += '{'
      choices += 1
      at += 2
    } else if (choices > 0 && (sign === '|' || sign === ')')) {
      done.text += sign === '|' ? ',' : `,${FILES}}`
      choices -= sign === '|' ? 0 : 1
      at += 1
    } else if (sign === '[') {
      const stop = listEnd(raw, at)
      // One that nobody closes is looked for to the end each time.
      budget.spend((stop || raw.length) - at)
      done.text += stop ? SIGN : FILES
      done.open += raw.slice(at, stop || at + 1)
      at = stop || at + 1
    } else {
      done.text +=
        sign === '?' ? SIGN : sign === '*' ? FILES : sign === '$' && next === '"' ? '' : sign
      done.open += sign
      at += 1
    }
  }
  return done
}
const isAscii = (text: string) => /^\p{ASCII}*$/u.test(text)

/** Of a name: after how many of its signs a word may be now. One set (of bits) each for words of no, one and more signs so far. */
type Places = readonly [number, number, number]
const NOWHERE: Places = [0, 0, 0]
const START: Places = [1, 0, 0]
const both = (a: Places, b: Places): Places => [a[0] | b[0], a[1] | b[1], a[2] | b[2]]
/** Anything may stand in a gap, so it goes on from there or from any later place. */
const later = (places: Places): Places => [-(places[0] & -places[0]), -(places[1] & -places[1]), -(places[2] & -places[2])] // prettier-ignore
const NAMES = [...RIGHTS].map((name) => {
  const where = new Map<string, number>()
  for (const [at, sign] of [...name].entries()) where.set(sign, (where.get(sign) ?? 0) | (1 << at))
  return { where, end: 1 << name.length }
})
const IN_NAME = new Set('abcdefghijklmnopqrstuvwxyz0123456789_.+-')

/** A word of it is the name of one that takes other rights, or may become one: two signs of it stand there. One walk for each name. */
function mayTakeRights(text: string, budget: Budget): boolean {
  budget.spend(text.length)
  const signs = [...text.toLowerCase()]
  return NAMES.some(({ where, end }) => {
    let places = START
    /** Of each open brace: where it began, and where its parts so far lead to. */
    const braces: { before: Places; after: Places; isList: boolean }[] = []
    for (const sign of signs) {
      const brace = braces.at(-1)
      if (IN_NAME.has(sign)) {
        const here = where.get(sign) ?? 0
        places = [0, (places[0] & here) << 1, ((places[1] | places[2]) & here) << 1]
        continue
      }
      if (places[2] & end) return true
      if (sign === GAP || sign === ONE || sign === FILES) places = both(later(places), START)
      else if (sign === SIGN) places = [0, places[0] << 1, (places[1] | places[2]) << 1]
      else if (sign === '{') {
        braces.push({ before: places, after: NOWHERE, isList: false })
      } else if (sign === ',' && brace) {
        brace.after = both(brace.after, places)
        brace.isList = true
        places = brace.before
      } else if (sign === '}' && brace) {
        braces.pop()
        // `{a..z}`, or a brace that is only one.
        places = brace.isList ? both(brace.after, places) : later(brace.before)
      } else places = START
    }
    return (places[2] & end) !== 0
  })
}
function putsRights(raw: string, budget: Budget): boolean {
  const { text, instead } = spell(raw, budget)
  return mayTakeRights(text, budget) || instead.some((one) => putsRights(one, budget))
}

/** Whether the name of a program can't be read, or takes other rights. Only the person's own folder may stand in a variable outside quotes. */
function isHidden(raw: string, isHome: boolean, budget: Budget): boolean {
  if (raw === '[' || raw === '[[') return false
  const own = isHome ? raw.replace(/^\$(?:HOME|\{HOME\})(?=\/)/, '') : raw
  const { text } = spell(own, budget)
  if (['{', GAP, FILES, SIGN].some((sign) => text.includes(sign))) return true
  const name = text.slice(text.lastIndexOf('/') + 1)
  return name.includes(ONE) || !isAscii(name) || RIGHTS_BY_NAME.has(name.toLowerCase())
}

const nameOf = (word: string | undefined) => (word === undefined ? '' : programOf(word).name)
/** The words that a shell reads again, here or elsewhere, and whether it reads what comes over a pipe too. */
function handed({ words, tokens, program }: Simple): { texts: readonly string[]; reads: boolean } {
  const name = nameOf(words[program])
  const own = words.slice(program + 1)
  if (FETCHERS.has(name))
    return own.some((word) => /^(?:-c|--call|exec|x|dlx)(?:=|$)/.test(word))
      ? { texts: own, reads: true }
      : { texts: [], reads: false }
  if (RUN_TEXT.has(name) || SHELLS.has(name) || (STARTS_OTHERS.has(name) && !WORK_ON_TEXT.has(name) && !CONTAINERS.has(name))) // prettier-ignore
    return { texts: name === 'alias' ? own.map((word) => word.replace(/^[^=]*=/, '')) : own, reads: true } // prettier-ignore
  // `docker exec c sh -c '…'`, also with "$SHELL", and the same behind a program that Score doesn't know.
  const isShell = (word: string, at: number) => {
    const { expands, hides } = tokens[program + 1 + at]!
    return /^(?:.*sh|busybox)$/.test(nameOf(word)) || ((expands || hides) && /^-\w*c/.test(own[at + 1] ?? '')) // prettier-ignore
  }
  const shell = takesAnything(name) ? -1 : own.findIndex(isShell)
  const rest = shell < 0 ? [] : own.slice(shell + 1)
  return {
    texts: rest.some((word) => /^-\w*c/.test(word)) ? rest : [],
    reads: shell >= 0 && CONTAINERS.has(name),
  }
}
const CURLY = /[\u{2018}-\u{201F}\u{00AB}\u{00BB}\u{2039}\u{203A}]/u

/**
 * Whether the names of all programs can be read as they stand, here and in every text that is handed to another shell; none takes
 * other rights; and outside quotes there is only what an English keyboard has. Throws when there is too much to read.
 */
export function isReadable(command: string): boolean {
  if (command.length > MAX_SIGNS) return false
  const budget = new Budget()
  /** A set also goes over what is added on the way, and holds each text once. */
  const texts = new Set([command])
  // `HOME="ls -la "; $HOME/x`.
  const isHome = !/(?<![$\w]|\$\{)HOME(?!\w)/.test(command)
  let isFed = false
  for (const text of texts) {
    budget.spend(text.length)
    const { commands, broken } = split(text)
    if (broken) return false
    for (const one of commands) {
      const { tokens, targets, program, wrappers } = one
      const all = [...tokens, ...targets.map(({ word }) => word)]
      if (all.some(({ raw }) => !isAscii(spell(raw, budget).open) || putsRights(raw, budget))) return false // prettier-ignore
      if ([...wrappers, program].some((at) => at >= 0 && isHidden(tokens[at]!.raw, isHome, budget))) return false // prettier-ignore
      const { texts: own, reads } = handed(one)
      for (const word of own) {
        if (putsRights(word, budget)) return false
        if (/[\s"'`\\;&|<>()]|\P{ASCII}/u.test(word)) texts.add(word)
      }
      isFed ||= reads && (one.fed || targets.some(({ op }) => op === '<') || tokens.some(({ hides }) => hides)) // prettier-ignore
    }
  }
  // What comes over a pipe or out of another command is read by that shell too, wherever it is written.
  if (!isFed) return true
  return !CURLY.test(command) && !command.split(/\s+/).some((word) => isPutTogether(word, budget))
}
/** Also when its quotes belong to the text around it: `echo 's"u"do ls' | sh`. */
const isPutTogether = (word: string, budget: Budget) =>
  [word, word.replace(/^["']+/, ''), word.replace(/["'\\]/g, '')].some((one) =>
    putsRights(one, budget),
  )
