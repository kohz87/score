import { RESERVED } from './carriers.ts'
import {
  decode,
  isWord,
  TooDeep,
  type Command,
  type Item,
  type Operator,
  type Word,
} from './words.ts'

export const MAX_LEVELS = 5

/** What reading finds out besides the commands. */
export interface Findings {
  /** A quote, a bracket or a heredoc has no end: what was read may be wrong. */
  broken: boolean
  /** Hands on the commands inside a substitution. */
  found(commands: Command[], level: number): void
}

const OPERATOR = /;;&|;&|;;|&&|&>>|&>|\|\||\|&|[;&|]/y
const REDIRECTION = /<<<|<<-|<<|<>|<&|<|>>|>&|>\||>/y
// Each run stops at the first character that means something, so no character is read twice at one level.
const ORDINARY = /[^ \t\r\n;&|<>()'"\\$`]+/y
const IN_DOUBLE = /[^"\\$`]+/y
const IN_BRACES = /[^}'"\\$`]+/y
const IN_HEREDOC = /[^\\$`]+/y
const NAME = /\$(?:[A-Za-z_]\w*|[0-9@*#?$!-])/y
const GLOB = /[*?[{]/

interface Heredoc {
  item: Operator
  end: string
  quoted: boolean
  tabs: boolean
}

/** Reads one text as a shell would, from left to right, and runs nothing. */
export class Reader {
  /** Places of line breaks inside quotes: data, not the end of a command. */
  readonly quotedBreaks: number[] = []
  private position = 0
  private readonly groups = new Map<number, number>()
  private readonly text: string
  private readonly findings: Findings
  private level: number

  constructor(text: string, findings: Findings, level: number) {
    if (level > MAX_LEVELS) throw new TooDeep()
    this.text = text
    this.findings = findings
    this.level = level
  }

  commands(): Command[] {
    return this.list(false)
  }

  private take(pattern: RegExp): string {
    pattern.lastIndex = this.position
    const found = pattern.exec(this.text)?.[0] ?? ''
    this.position += found.length
    return found
  }

  private broken(): void {
    this.findings.broken = true
  }

  /** Commands up to the end, or up to the bracket that closes this group. */
  private list(inGroup: boolean): Command[] {
    const { text } = this
    const done: Command[] = []
    let items: Item[] = []
    let from = 0
    let hasCase = false
    let compared = false
    let waiting: Heredoc[] = []
    const finish = (end: string): void => {
      const raw = items.length > 0 ? text.slice(from, this.position).trim() : ''
      if (raw || end) done.push({ items, raw, end, ...(compared ? { compared } : {}) })
      items = []
      compared = false
    }
    const push = (item: Item, at: number): void => {
      if (items.length === 0) from = at
      items.push(item)
    }
    for (;;) {
      const at = this.position
      const char = text[at]
      if (char === undefined) {
        if (inGroup || waiting.length > 0) this.broken()
        finish('')
        return done
      }
      if (char === ' ' || char === '\t' || char === '\r') this.position += 1
      else if (char === '\\' && text[at + 1] === '\n') this.position += 2
      else if (char === '\n') {
        finish('\n')
        this.position += 1
        for (const heredoc of waiting) this.heredoc(heredoc)
        waiting = []
      } else if (char === '#') {
        const end = text.indexOf('\n', at)
        this.position = end < 0 ? text.length : end
      } else if (char === ')') {
        finish(inGroup ? '' : ')')
        this.position += 1
        if (inGroup) {
          // `$(case x in a) …` ends at another bracket than the one read here.
          if (hasCase || waiting.length > 0) this.broken()
          return done
        }
        if (!hasCase) this.broken()
      } else if (char === '(') {
        finish('(')
        // `((…))` too: arithmetic to bash, but a shell without it runs what is inside.
        for (const command of this.group().commands) done.push(command)
        done.push({ items: [], raw: '', end: ')' })
      } else if ((char === '<' || char === '>') && text[at + 1] !== '(') {
        const op = this.take(REDIRECTION)
        const item: Operator = { op }
        push(item, at)
        while (text[this.position] === ' ' || text[this.position] === '\t') this.position += 1
        const target = this.word()
        if (target.raw) items.push(target)
        if (op === '<<<') item.body = target.value
        else if (op.startsWith('<<') && target.raw)
          waiting.push({ item, end: target.value, quoted: target.quoted, tabs: op === '<<-' })
      } else if (char === ';' || char === '&' || char === '|') {
        OPERATOR.lastIndex = at
        const op = OPERATOR.exec(text)![0]
        if (op.startsWith('&>')) {
          push({ op }, at)
          this.position += op.length
          while (text[this.position] === ' ') this.position += 1
          const target = this.word()
          if (target.raw) items.push(target)
        } else {
          finish(op)
          this.position += op.length
        }
      } else {
        const word = this.word()
        const next = text[this.position]
        if (/^\d+$/.test(word.raw) && (next === '<' || next === '>')) push({ op: word.raw }, at)
        else push(word, at)
        if (word.raw === 'case') hasCase = true
        // Only where a command's name stands: `echo [[` prints it.
        if (
          word.raw === '[[' &&
          items.slice(0, -1).every((item) => isWord(item) && RESERVED.has(item.raw))
        ) {
          // `! [[ a && b` reaches `b` in a shell that has no `[[`, and so does `[[ a || b`.
          let reached = items.some((item) => isWord(item) && item.raw === '!')
          this.condition(push, (end) => {
            finish(end)
            reached ||= end === '||'
            compared = !reached
          })
        }
      }
    }
  }

  /**
   * `[[ a && $b ]]`. The sandbox's shell may not know `[[`: then it is a program that doesn't exist, and what follows `&&` or
   * `||` is a command. So each side is read as one, and whatever isn't part of a condition is left to `list`.
   */
  private condition(push: (item: Item, at: number) => void, next: (end: string) => void): void {
    const { text } = this
    /** Open brackets: those around a side, and those of a pattern (`^(a|b)$`), which no other shell can read. */
    let sides = 0
    let patterns = 0
    let empty = false
    for (;;) {
      const at = this.position
      const char = text[at]
      const pair = text.slice(at, at + 2)
      if (char === undefined) return this.broken()
      if (char === ' ' || char === '\t' || char === '\r') this.position += 1
      else if (pair === '\\\n') this.position += 2
      else if (char === '(') {
        if (empty) {
          sides += 1
          next('(')
        } else patterns += 1
        this.position += 1
      } else if (char === ')') {
        if (patterns > 0) patterns -= 1
        else if (sides > 0) {
          sides -= 1
          // What ends here is a side, not a pattern of `case`.
          next('')
          empty = false
        } else return
        this.position += 1
      } else if (char === '|' && patterns > 0) this.position += 1
      else if (pair === '&&' || pair === '||') {
        next(pair)
        this.position += 2
        empty = true
      } else if ((char === '<' || char === '>') && text[at + 1] !== '(') {
        const op = this.take(REDIRECTION)
        if (op.length > 1) {
          this.position = at
          return
        }
        push({ op }, at)
        empty = false
      } else if (/[\n;&|#]/.test(char)) return
      else {
        const word = this.word()
        push(word, at)
        if (word.raw === ']]') return
        // `|| ! (ls)` is still a side of its own.
        empty &&= RESERVED.has(word.raw)
      }
    }
  }

  /** From a bracket to the one that closes it. `$((…))` is arithmetic when the inner pair spans it all. */
  private group(): { commands: Command[]; arithmetic: boolean } {
    const open = this.position
    this.deeper()
    this.position += 1
    const commands = this.list(true)
    this.level -= 1
    this.groups.set(open, this.position)
    return { commands, arithmetic: this.groups.get(open + 1) === this.position - 1 }
  }

  private deeper(): void {
    if (this.level >= MAX_LEVELS) throw new TooDeep()
    this.level += 1
  }

  private heredoc({ item, end, quoted, tabs }: Heredoc): void {
    const { text } = this
    const from = this.position
    while (this.position < text.length) {
      const at = this.position
      const next = text.indexOf('\n', at)
      const stop = next < 0 ? text.length : next
      const line = text.slice(at, stop)
      this.position = Math.min(stop + 1, text.length)
      if ((tabs ? line.replace(/^\t+/, '') : line) !== end) continue
      item.body = text.slice(from, at)
      if (!quoted) new Reader(item.body, this.findings, this.level).substitutions()
      return
    }
    item.body = text.slice(from)
    this.broken()
  }

  /** The body of a heredoc whose end isn't quoted: text, but the shell runs what is in `$(…)` and backticks. */
  private substitutions(): void {
    const unused = newWord()
    while (this.position < this.text.length) {
      if (this.take(IN_HEREDOC)) continue
      if (this.text[this.position] === '\\') this.position += 2
      else this.expansion(unused, true)
    }
  }

  private word(): Word {
    const { text } = this
    const from = this.position
    const word = newWord()
    for (;;) {
      const run = this.take(ORDINARY)
      if (run) {
        const slash = run.lastIndexOf('/')
        if (slash >= 0) word.unsure = false
        if (GLOB.test(run.slice(slash + 1))) word.unsure = true
        word.value += run
        continue
      }
      const at = this.position
      const char = text[at]
      if (char === '\\') {
        const next = text[at + 1]
        this.position = Math.min(at + 2, text.length)
        if (next === undefined) this.broken()
        else if (next !== '\n') {
          word.value += next
          word.quoted = true
          if (next === '/') word.unsure = false
        }
      } else if (char === "'") {
        const end = this.closing(at + 1)
        this.literal(word, text.slice(at + 1, end))
        this.position = Math.min(end + 1, text.length)
      } else if (char === '"') this.double(word)
      else if (char === '$' || char === '`') this.expansion(word, false)
      else if (char === '(' && /[=?*+@!]/.test(at > from ? text[at - 1]! : '')) {
        // A list (`a=(b c)`) or a pattern (`*.@(js|ts)`): words, not commands. But `!(ls)` is `! (ls)` to most shells.
        const { commands } = this.group()
        if (text.slice(from, at) === '!') this.findings.found(commands, this.level + 1)
        word.value += text.slice(at, this.position)
        word.unsure = word.hides = true
      } else if ((char === '<' || char === '>') && text[at + 1] === '(') {
        this.position += 1
        this.findings.found(this.group().commands, this.level + 1)
        word.value += text.slice(at, this.position)
        word.unsure = word.hides = true
      } else break
    }
    word.raw = text.slice(from, this.position)
    return word
  }

  private literal(word: Word, text: string): void {
    word.value += text
    word.quoted = true
    if (text.includes('/')) word.unsure = false
  }

  /** The place of the closing `'`. */
  private closing(from: number): number {
    const end = this.text.indexOf("'", from)
    if (end < 0) this.broken()
    const stop = end < 0 ? this.text.length : end
    this.breaks(from, stop)
    return stop
  }

  private breaks(from: number, to: number): void {
    for (
      let at = this.text.indexOf('\n', from);
      at >= 0 && at < to;
      at = this.text.indexOf('\n', at + 1)
    )
      this.quotedBreaks.push(at)
  }

  private double(word: Word): void {
    const { text } = this
    this.position += 1
    word.quoted = true
    for (;;) {
      const at = this.position
      const run = this.take(IN_DOUBLE)
      if (run) {
        if (run.includes('\n')) this.breaks(at, this.position)
        this.literal(word, run)
        continue
      }
      const char = text[at]
      if (char === undefined) return this.broken()
      if (char === '"') {
        this.position += 1
        return
      }
      if (char === '\\') {
        const next = text[at + 1] ?? ''
        this.position = Math.min(at + 2, text.length)
        if (next !== '\n') word.value += /[$`"\\]/.test(next) ? next : `\\${next}`
      } else this.expansion(word, true)
    }
  }

  /** `$name`, `${…}`, `$(…)`, `$((…))`, `$'…'` and backticks, from their first character. */
  private expansion(word: Word, inDouble: boolean): void {
    const { text } = this
    const at = this.position
    const next = text[at + 1]
    if (text[at] === '`') this.backticks()
    else if (next === '(') {
      this.position += 1
      const { commands, arithmetic } = this.group()
      if (!arithmetic) this.findings.found(commands, this.level + 1)
    } else if (next === '{') this.braces(inDouble)
    else if (next === "'" && !inDouble) {
      this.position += 2
      while (this.position < text.length && text[this.position] !== "'")
        this.position += text[this.position] === '\\' ? 2 : 1
      if (this.position >= text.length) this.broken()
      this.literal(word, decode(text.slice(at + 2, this.position)))
      this.position = Math.min(this.position + 1, text.length)
      return
    } else if (next === '"' && !inDouble) {
      this.position += 1
      return this.double(word)
    } else if (!this.take(NAME)) {
      this.position += 1
      word.value += '$'
      return
    }
    word.value += text.slice(at, this.position)
    word.expands = word.unsure = true
    if (text[at] === '`' || next === '(') word.hides = true
  }

  private backticks(): void {
    const { text } = this
    const from = this.position + 1
    let end = from
    while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1
    if (end >= text.length) this.broken()
    this.position = Math.min(end + 1, text.length)
    const body = text.slice(from, end).replace(/\\([`\\$])/g, '$1')
    const level = this.level + 1
    this.findings.found(new Reader(body, this.findings, level).commands(), level)
  }

  /** `${name:-…}`: a value, but it can hold substitutions. */
  private braces(inDouble: boolean): void {
    const { text } = this
    const unused = newWord()
    this.deeper()
    this.position += 2
    for (;;) {
      if (this.take(IN_BRACES)) continue
      const char = text[this.position]
      if (char === undefined) {
        this.broken()
        break
      }
      if (char === '}') {
        this.position += 1
        break
      }
      if (char === '\\') this.position = Math.min(this.position + 2, text.length)
      else if (char === '"') this.double(unused)
      else if (char === "'")
        this.position = inDouble ? this.position + 1 : this.closing(this.position + 1) + 1
      else this.expansion(unused, inDouble)
    }
    this.level -= 1
  }
}

const newWord = (): Word => ({
  raw: '',
  value: '',
  quoted: false,
  expands: false,
  hides: false,
  unsure: false,
})
