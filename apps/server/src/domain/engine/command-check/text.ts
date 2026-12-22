import { lowerButFlags } from './normalise.ts'

// Hermes' expressions hold parts like `\bfind\b.*-delete` that read the rest of the text once per `find`. These helpers
// answer the same question in one pass.

/** The next match at or after a position. Positions must not go down: that is what makes a whole pass linear. */
export class Next {
  private at = -1
  private readonly text: string
  private readonly pattern: RegExp

  /** `pattern` needs the flag `g`. */
  constructor(text: string, pattern: RegExp) {
    this.text = text
    this.pattern = pattern
  }
  from(position: number): number {
    if (this.at >= position) return this.at
    this.pattern.lastIndex = position
    this.at = this.pattern.exec(this.text)?.index ?? Infinity
    return this.at
  }
}

/** Whether the patterns (flag `g`) occur one after another: `a.*b.*c`. Each takes its first match after the one before. */
export function inOrder(text: string, ...patterns: readonly RegExp[]): boolean {
  let position = 0
  for (const pattern of patterns) {
    pattern.lastIndex = position
    if (!pattern.test(text)) return false
    position = pattern.lastIndex
  }
  return true
}

/** Where a command can start, after `sudo`, `env A=b`, `nohup` and the like: its place in the text, its word, and the rest of that word. */
interface Start {
  offset: number
  word: number
  name: string
}

/** A text with what several patterns need of it, each made once and only when asked for. */
export class CheckText {
  /** All lower case. */
  readonly low: string
  private readonly text: string
  private flagText: string | undefined
  private wordList: string[] | undefined
  private offsets: number[] = []
  private flagEnds: Int32Array | undefined
  private startList: Start[] | undefined
  private simpleList: string[] | undefined
  private readonly named = new Map<string, number[]>()

  constructor(text: string) {
    this.text = text
    this.low = text.toLowerCase()
  }

  /** Lower case, but words that start with a dash keep theirs. */
  get flags(): string {
    return (this.flagText ??= lowerButFlags(this.text))
  }

  get words(): readonly string[] {
    if (!this.wordList) {
      this.wordList = []
      for (const { index, 0: word } of this.low.matchAll(/\S+/g)) {
        this.wordList.push(word)
        this.offsets.push(index)
      }
    }
    return this.wordList
  }

  /** The text cut at `;`, `|`, `&` and line breaks, quoted or not. */
  get simple(): readonly string[] {
    return (this.simpleList ??= this.low.split(/[;|&\n]+/))
  }

  /** The words that end in this name: `rm`, `(rm`, `/bin/rm`, but not `farm`. */
  ending(name: string): readonly number[] {
    let found = this.named.get(name)
    if (!found) {
      found = []
      for (const [index, word] of this.words.entries())
        if (word.endsWith(name) && !/\w/.test(word.charAt(word.length - name.length - 1)))
          found.push(index)
      this.named.set(name, found)
    }
    return found
  }

  /** The first word from `index` on that isn't a flag. */
  afterFlags(index: number): number {
    if (!this.flagEnds) {
      const { words } = this
      this.flagEnds = new Int32Array(words.length + 2).fill(words.length)
      for (let at = words.length - 1; at >= 0; at -= 1)
        this.flagEnds[at] = words[at]!.startsWith('-') ? this.flagEnds[at + 1]! : at
    }
    return this.flagEnds[index] ?? this.words.length
  }

  /** Whether a flag right after one of these words passes: `name(\s+-\S*)*\s+<flag>`. No flag is looked at twice. */
  flagAfter(indexes: readonly number[], passes: (word: string, next: string) => boolean): boolean {
    let done = 0
    for (const index of indexes) {
      const end = this.afterFlags(index + 1)
      for (let at = Math.max(index + 1, done); at < end; at += 1)
        if (passes(this.words[at]!, this.words[at + 1] ?? '')) return true
      done = Math.max(done, end)
    }
    return false
  }

  /**
   * Whether a word that passes follows one of these, with only flags between, each with at most one value:
   * `docker -c name --tls stop`. Worked out from the last word to the first, so every word is looked at once.
   */
  reaches(indexes: readonly number[], passes: (word: string, next: string) => boolean): boolean {
    if (indexes.length === 0) return false
    const { words } = this
    const reach = new Uint8Array(words.length + 3)
    const isFlag = (word: string | undefined): boolean =>
      word !== undefined && word.length > 1 && word.startsWith('-')
    for (let at = words.length - 1; at > indexes[0]!; at -= 1) {
      const through =
        isFlag(words[at]) &&
        (reach[at + 1] === 1 || (!isFlag(words[at + 1]) && reach[at + 2] === 1))
      if (through || passes(words[at]!, words[at + 1] ?? '')) reach[at] = 1
    }
    return indexes.some((index) => reach[index + 1] === 1)
  }

  /**
   * Hermes' `_CMDPOS`: the text's start, a line's start, after a backtick and after `$(`; then `sudo` with flags, `env` with
   * values, and `exec`, `nohup`, `setsid`, `time`. A scanner: as an expression it reads a run of line breaks once per break.
   */
  get starts(): readonly Start[] {
    if (this.startList) return this.startList
    const { low, words, offsets } = this
    const found = new Map<number, Start>()
    const skip = (pattern: RegExp): ((index: number) => number) => {
      const ends = new Int32Array(words.length + 2).fill(words.length)
      for (let at = words.length - 1; at >= 0; at -= 1)
        ends[at] = pattern.test(words[at]!) ? ends[at + 1]! : at
      return (index) => ends[index] ?? words.length
    }
    let values: ((index: number) => number) | undefined
    let wrappers: ((index: number) => number) | undefined
    let word = 0
    let last = -1
    const add = (position: number): void => {
      while (word < words.length && offsets[word]! + words[word]!.length <= position) word += 1
      if (word === words.length) return
      const offset = Math.max(position, offsets[word]!)
      if (offset === last) return
      last = offset
      let index = word
      const name = (): string =>
        index === word
          ? low.slice(offset, offsets[word]! + words[word]!.length)
          : (words[index] ?? '')
      if (name() === 'sudo') index = this.afterFlags(index + 1)
      if (name() === 'env') index = (values ??= skip(/^\w+=/))(index + 1)
      if (/^(?:exec|nohup|setsid|time)$/.test(name()))
        index = (wrappers ??= skip(/^(?:exec|nohup|setsid|time)$/))(index + 1)
      if (index === words.length) return
      const at = index === word ? offset : offsets[index]!
      found.set(at, { offset: at, word: index, name: name() })
    }
    add(0)
    for (const { index, 0: mark } of low.matchAll(/[\n`]|\$\(/g)) add(index + mark.length)
    return (this.startList = [...found.values()].sort((a, b) => a.offset - b.offset))
  }

  /** Whether a command starts with this. `pattern` needs the flag `y`. */
  startsWith(pattern: RegExp): boolean {
    return this.starts.some(({ offset }) => {
      pattern.lastIndex = offset
      return pattern.test(this.low)
    })
  }

  /** The words, by index, where a command of exactly this name starts. */
  startsNamed(...names: readonly string[]): number[] {
    return this.starts.flatMap(({ name, word }) => (names.includes(name) ? [word] : []))
  }

  /** Where a word begins in the text. */
  offsetOf(word: number): number {
    return this.offsets[word] ?? this.low.length
  }
}

/** One pattern: the category it gives, and its test. */
export interface PatternRow {
  key: string
  /** The test runs only on a text that holds one of these, in lower case. None: always. */
  needs: readonly string[]
  /** Quoted text is data to this pattern, not commands. */
  unquoted?: true
  test(text: CheckText): boolean
}
