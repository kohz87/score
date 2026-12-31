import { SHELLS } from './carriers.ts'
import { INTERPRETER, RIGHTS, STARTS_OTHERS } from './plain-programs.ts'
import { split, type Simple } from './split.ts'
import { decode, programOf } from './words.ts'

// Whether every name of a program in a command can be read, and none takes other rights (decision 273). The shell puts words
// together: `sud"o"`, `s{u,}do`, `s$@udo` are all sudo. So each word is spelled as the shell would, with a gap where only running it tells.

/** Something nobody can read here, and something that the shell looks up among the files. No command on a card holds these signs. */
const GAP = '\u{E000}'
const FILES = '\u{E001}'
/** More ways to read one word than anybody writes. */
const MOST = 128
/** Only as the name of a program: `please` is an ordinary word too. */
const RIGHTS_BY_NAME = new Set(['ksu', 'please', 'super', 'calife'])
/** They take a text and work on it, unlike the others that start programs. */
const WORK_ON_TEXT = new Set('awk gawk mawk nawk sed gsed less more most pg split csplit dc bc openssl gpg uncompress nano npx bunx pnpx'.split(' ')) // prettier-ignore
const FETCHERS = new Set(['npm', 'pnpm', 'yarn', 'npx', 'bunx', 'pnpx', 'bun'])

/** From an opening bracket to behind the one that closes it, over quotes. */
function closing(text: string, from: number, open: string, close: string): number {
  let depth = 0
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at]!
    if (sign === '\\') at += 1
    else if (sign === "'" && open === '(') at = Math.max(at, text.indexOf("'", at + 1))
    else if (sign === open) depth += 1
    else if (sign === close && (depth -= 1) === 0) return at + 1
  }
  return text.length
}
/** Where `$name`, `${…}`, `$(…)` or `…` in backticks ends; `from` when it is only a sign. */
function endOf(text: string, from: number): number {
  if (text[from] === '`') {
    const end = text.slice(from + 1).search(/(?<!\\)`/)
    return end < 0 ? text.length : from + end + 2
  }
  if (text[from + 1] === '(') return closing(text, from + 1, '(', ')')
  if (text[from + 1] === '{') return closing(text, from + 1, '{', '}')
  return (
    from + (/^\$(?:[A-Za-z_]\w*|[0-9@*#?$!-])/.exec(text.slice(from, from + 200))?.[0].length ?? 0)
  )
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
}
function spell(raw: string): Spelled {
  let [text, open] = ['', '']
  let quoted = false
  for (let at = 0; at < raw.length;) {
    const sign = raw[at]!
    const end = sign === '$' || sign === '`' ? endOf(raw, at) : at
    if (end > at) {
      text += GAP
      at = end
    } else if (sign === '"') {
      quoted = !quoted
      at += 1
    } else if (sign === '\\') {
      const next = raw[at + 1] ?? ''
      if (next !== '\n') text += quoted && !/[$`"\\]/.test(next) ? '_' : plain(next)
      open += quoted || isAsciiSign(next) ? '' : next
      at += 2
    } else if (quoted) {
      text += plain(sign)
      at += 1
    } else if (sign === "'" || (sign === '$' && raw[at + 1] === "'")) {
      const from = at + (sign === '$' ? 2 : 1)
      let stop = from
      while (stop < raw.length && raw[stop] !== "'")
        stop += sign === '$' && raw[stop] === '\\' ? 2 : 1
      const inner = raw.slice(from, stop)
      text += plain(sign === '$' ? decode(wide(inner)) : inner)
      at = stop + 1
    } else if ((sign === '<' || sign === '>') && raw[at + 1] === '(') {
      text += GAP
      at = closing(raw, at + 1, '(', ')')
    } else {
      const list = sign === '[' ? /^\[[^\]\s]+\]/.exec(raw.slice(at, at + 200))?.[0] : undefined
      text += list || /[*?]/.test(sign) ? FILES : sign === '$' && raw[at + 1] === '"' ? '' : sign
      open += list ?? sign
      at += list?.length ?? 1
    }
  }
  return { text, open }
}
const isAsciiSign = (sign: string) => /^\p{ASCII}?$/u.test(sign)

/** `s{u,}do` is two words. */
function readings(text: string): string[] {
  const done: string[] = []
  const open = [text]
  while (open.length > 0) {
    if (done.length + open.length > MOST) return [GAP]
    const one = open.pop()!
    const found = /\{([^{}]*)\}/.exec(one)
    if (!found) {
      done.push(one)
      continue
    }
    const [all, inner = ''] = found
    const ways = inner.includes(',')
      ? inner.split(',')
      : [inner === '' || inner.includes('..') ? GAP : `_${inner}_`]
    for (const way of ways)
      open.push(one.slice(0, found.index) + way + one.slice(found.index + all.length))
  }
  return done
}

const GAPS = new RegExp(`[${GAP}${FILES}]`, 'gu')
const BETWEEN = new RegExp(`[^\\w.+${GAP}${FILES}-]+`, 'u')
/** It is the name of one that takes other rights, or may become one: two letters of it stand there. */
function mayTakeRights(name: string): boolean {
  const low = name.toLowerCase()
  if (low.split(GAPS).some((part) => RIGHTS.has(part))) return true
  if (low.search(GAPS) < 0 || low.endsWith(FILES) || low.replace(GAPS, '').length < 2) return false
  const like = new RegExp(`^${low.replace(/[.+]/g, '\\$&').replace(GAPS, '.*')}$`, 'u')
  return [...RIGHTS].some((one) => like.test(one))
}
const namesIn = (raw: string) => readings(spell(raw).text).flatMap((one) => one.split(BETWEEN))

/** The same of a word whose quotes may belong to the text around it: `echo 's"u"do ls' | sh`. */
const isPutTogether = (word: string) =>
  [word, word.replace(/^["']+/, ''), word.replace(/["'\\]/g, '')].some((one) =>
    namesIn(one).some(mayTakeRights),
  )

/** Whether the name of a program can't be read, or takes other rights. */
function isHidden(raw: string): boolean {
  return readings(spell(raw).text).some((one) => {
    const name = one.slice(one.lastIndexOf('/') + 1)
    return name.search(GAPS) >= 0 || !isAsciiSign(name.replace(/\p{ASCII}/gu, '')) || RIGHTS_BY_NAME.has(name.toLowerCase()) // prettier-ignore
  })
}

const nameOf = ({ words, program }: Simple) => (program < 0 ? '' : programOf(words[program]!).name)
/** It hands words that it is given to a shell of its own, here or elsewhere. */
function handsText(command: Simple): boolean {
  const name = nameOf(command)
  if (FETCHERS.has(name))
    return command.words.some((word) => /^(?:-c|--call|exec|x|dlx)(?:=|$)/.test(word))
  return (
    (SHELLS.has(name) || STARTS_OTHERS.has(name)) &&
    !WORK_ON_TEXT.has(name) &&
    !INTERPRETER.test(name)
  )
}
const CURLY = /[\u{2018}-\u{201F}\u{00AB}\u{00BB}\u{2039}\u{203A}]/u

/**
 * Whether the names of all programs can be read as they stand, here and in every text that is handed to another shell; none takes
 * other rights; and outside quotes there is only what an English keyboard has.
 */
export function isReadable(command: string, depth = 0): boolean {
  if (depth > 4) return false
  const { commands } = split(command)
  for (const one of commands) {
    const { tokens, targets, program, wrappers } = one
    const all = [...tokens, ...targets.map(({ word }) => word)]
    if (all.some(({ raw }) => !/^\p{ASCII}*$/u.test(spell(raw).open))) return false
    if (all.some(({ raw, value }) => RIGHTS.has(programOf(value).name) || namesIn(raw).some(mayTakeRights))) return false // prettier-ignore
    if ([...wrappers, program].some((at) => at >= 0 && !/^\[{1,2}$/.test(tokens[at]!.raw) && isHidden(tokens[at]!.raw))) return false // prettier-ignore
    if (!handsText(one)) continue
    const own = one.words.slice(program + 1)
    if (own.some((word) => CURLY.test(word) && !isReadable(word, depth + 1))) return false
    if (own.some((word) => /\s/.test(word) && !isReadable(word, depth + 1))) return false
    // What comes over a pipe or out of another command is read by that shell too, wherever it is written.
    if (one.fed || targets.some(({ op }) => op === '<') || tokens.some(({ hides }) => hides)) {
      if (CURLY.test(command)) return false
      if (command.split(/\s+/).some(isPutTogether)) return false
    }
  }
  return true
}
