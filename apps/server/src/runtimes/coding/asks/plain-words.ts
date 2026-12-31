// The commands that need no shell to be understood: words, quotes, pipes and files, and of all that a shell works out only the value
// of a name. Everything else is refused, not read, so that a form nobody thought of is refused too (AM-9). For other questions
// the reader in `domain/engine/command-check` takes any command apart as well as it can.

export interface PlainWord {
  /** As the program gets it; the value of a name stands there as written. */
  value: string
  raw: string
  /** Holds `$NAME`. */
  named: boolean
  /** Holds it outside of quotes, so that it may become several words. */
  loose: boolean
}

export interface PlainCommand {
  words: PlainWord[]
  files: { op: string; target: PlainWord }[]
}

/** To bash these are part of a word, and to others a space: `\r#` would begin a comment for one of them. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\0-\x08\x0b-\x1f\x7f]/
const BLANK = /(?:[ \t]|\\\n)+/y
const COMMENT = /#[^\n]*/y
const FILE = /\d*(?:<<<|<<-|<<|<>|<&|<|>>|>&|>\||>)|&>>?/y
const BETWEEN = /&&|\|\||\|&|[;&|\n]/y
/** Outside of quotes. A `~` means a home only at the start of a word, or after a sign such as `=`. */
const ORDINARY = /(?:[\p{L}\p{N}_./:@%+=,^-]|(?<=[\p{L}\p{N}_])~)+/uy
const ESCAPED = /\\([^\n])/y
const SINGLE = /'([^']*)'/y
/** A `$` before these signs is only that sign. */
const IN_DOUBLE = /(?:[^"\\$`]|\$(?=["/|)\s.,:;%]))+/y
/** `$_` is the last word of the command before, whatever that was. */
const NAMED = /\$(?!_\b|\{_\})(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})/y
/** The brackets of `[ -f a ]`, which are words of their own. */
const BRACKET = /[[\]](?=[\s;&|)]|$)/y
const HEREDOC_END = /^(?:[\w.-]+|'[\w.-]+'|"[\w.-]+"|\\[\w.-]+)$/
/** What may stand behind a word. */
const AFTER = /^(?:[\s;&|<>)]|$)/

class NotPlain extends Error {}

class PlainReader {
  private at = 0
  private readonly text: string
  constructor(text: string) {
    this.text = text
  }

  private take(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.at
    const found = pattern.exec(this.text)
    if (found) this.at += found[0].length
    return found
  }

  commands(): PlainCommand[] {
    const done: PlainCommand[] = []
    let now: PlainCommand = { words: [], files: [] }
    let waiting: { op: string; end: PlainWord }[] = []
    let opened = false
    const finish = () => {
      if (now.words.length + now.files.length > 0) done.push(now)
      now = { words: [], files: [] }
    }
    while (this.at < this.text.length) {
      if (this.take(BLANK) || this.take(COMMENT)) continue
      if (this.text[this.at] === '(') {
        // `((` is arithmetic, and a bracket behind a word belongs to it.
        if (opened || now.words.length + now.files.length > 0) throw new NotPlain()
        this.at += 1
        opened = true
        continue
      }
      opened = false
      if (this.text[this.at] === ')') {
        this.at += 1
        finish()
        continue
      }
      const file = this.take(FILE)
      if (file) {
        const op = file[0].replace(/^\d+/, '')
        this.take(BLANK)
        const target = this.word(true)
        if (target.named) throw new NotPlain()
        if (op === '<<' || op === '<<-') waiting.push({ op, end: target })
        now.files.push({ op, target })
        continue
      }
      const between = this.take(BETWEEN)
      if (between) {
        finish()
        if (between[0] !== '\n') continue
        for (const one of waiting) this.heredoc(one)
        waiting = []
        continue
      }
      now.words.push(this.word(waiting.length > 0))
    }
    if (waiting.length > 0) throw new NotPlain()
    finish()
    return done
  }

  /** With a heredoc still to come a line break inside quotes could be taken for the one it begins after. */
  private word(oneLine: boolean): PlainWord {
    const from = this.at
    const word: PlainWord = { value: '', raw: '', named: false, loose: false }
    const bracket = this.take(BRACKET)
    if (bracket) return { ...word, value: bracket[0], raw: bracket[0] }
    for (;;) {
      const literal = this.take(ORDINARY)?.[0] ?? this.take(ESCAPED)?.[1] ?? this.take(SINGLE)?.[1]
      if (literal !== undefined) word.value += literal
      else if (this.text[this.at] === '"') this.double(word)
      else if (this.text.startsWith('\\\n', this.at)) this.at += 2
      else {
        const name = this.take(NAMED)
        if (!name) break
        word.value += name[0]
        word.named = word.loose = true
      }
    }
    // Nothing was read, or what follows is no part of a plain word: a pattern, a brace, a substitution.
    if (this.at === from || !AFTER.test(this.text[this.at] ?? '')) throw new NotPlain()
    word.raw = this.text.slice(from, this.at)
    if (oneLine && word.raw.includes('\n')) throw new NotPlain()
    return word
  }

  private double(word: PlainWord): void {
    this.at += 1
    while (this.text[this.at] !== '"') {
      const literal = this.take(IN_DOUBLE)
      const name = literal ? null : this.take(NAMED)
      if (name) word.named = true
      const read = literal ?? name
      if (read) {
        word.value += read[0]
        continue
      }
      const next = this.text[this.at + 1]
      if (this.text[this.at] !== '\\' || next === undefined) throw new NotPlain()
      if (next !== '\n') word.value += /["\\$`]/.test(next) ? next : `\\${next}`
      this.at += 2
    }
    this.at += 1
  }

  /** The shell works out what is in the text, unless its end word is quoted. */
  private heredoc({ op, end }: { op: string; end: PlainWord }): void {
    if (!HEREDOC_END.test(end.raw)) throw new NotPlain()
    const quoted = end.raw !== end.value
    while (this.at < this.text.length) {
      const stop = this.text.indexOf('\n', this.at)
      const line = this.text.slice(this.at, stop < 0 ? this.text.length : stop)
      this.at = stop < 0 ? this.text.length : stop + 1
      if ((op === '<<-' ? line.replace(/^\t+/, '') : line) === end.value) return
      if (!quoted && /[$`\\]/.test(line)) throw new NotPlain()
    }
    throw new NotPlain()
  }
}

/** Null: the shell would work something out, or this isn't written in a way that Score surely reads as it does. */
export function plainCommands(text: string): PlainCommand[] | null {
  if (CONTROLS.test(text)) return null
  try {
    return new PlainReader(text).commands()
  } catch (error) {
    if (error instanceof NotPlain) return null
    throw error
  }
}
