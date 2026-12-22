import { carriedBy, DATA_WORDS, gitOptions, RESERVED, WRAPPERS } from './carriers.ts'
import { normalise } from './normalise.ts'
import { Reader, type Findings } from './reader.ts'
import { isWord, programOf, shown, TooDeep, type Command, type Word } from './words.ts'

const MAX_COMMANDS = 200

/** The commands of one place (the text itself, a `$(…)`, the text of `bash -c`), each with its name at the start of a line. */
export interface Context {
  /** Without needless quotes, paths before the names, and wrappers such as `sudo`. */
  plain: string
  /** The same, without what is quoted. */
  bare: string
}

export interface Split {
  /** Every simple command: as written, and as `name words` where that differs. */
  parts: string[]
  contexts: Context[]
  /** The command, with the line breaks inside quotes as spaces. */
  text: string
  /** A person has to look: Score can't tell what this runs. */
  tooComplex: boolean
  /** The reading stopped or went wrong, so `contexts` may miss something. */
  broken: boolean
}

const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/

class Splitter implements Findings {
  readonly parts = new Set<string>()
  readonly contexts: Context[] = []
  broken = false
  tooComplex = false
  private count = 0

  read(text: string, level: number): Reader {
    const reader = new Reader(text, this, level)
    this.found(reader.commands(), level)
    return reader
  }

  found(commands: Command[], level: number): void {
    const context: Context = { plain: '', bare: '' }
    this.contexts.push(context)
    for (const command of commands) this.command(command, context, level)
  }

  private command({ items, raw, end }: Command, context: Context, level: number): void {
    if (raw) {
      this.parts.add(raw)
      this.count += 1
      if (this.count > MAX_COMMANDS) this.tooComplex = true
    }
    const words = items.filter(
      (item, at): item is Word => isWord(item) && !(at > 0 && isOperatorWithTarget(items[at - 1]!)),
    )
    // The words before `)` in a `case` are patterns.
    const name = end === ')' ? -1 : this.nameAt(words, level)
    const program = name < 0 ? null : programOf(words[name]!.value)
    const named = program?.name ?? null
    const args = name < 0 ? [] : words.slice(name + 1)
    const skipped = new Set(
      named === 'git' ? args.slice(0, gitOptions(args.map((w) => w.value))) : [],
    )
    const heredocs = items.flatMap((item) =>
      !isWord(item) && item.body !== undefined ? [item.body] : [],
    )
    if (named !== null) {
      const carried = carriedBy(
        named,
        args.map((word) => word.value),
        heredocs,
      )
      if (carried.unreadable) this.tooComplex = true
      for (const text of carried.commands) this.read(text, level + 1)
    }
    let own: string[] = []
    const bare: string[] = []
    for (const item of items) {
      if (!isWord(item)) {
        own.push(item.op)
        bare.push(item.op)
      } else if (name >= 0 && item === words[name]) {
        context.plain += `${own.join(' ')}\n`
        own = [program!.name + program!.rest]
        bare.push(`\n${program!.name}${program!.rest}`)
      } else if (!skipped.has(item)) {
        own.push(shown(item, false))
        bare.push(shown(item, true))
      }
    }
    const text = own.filter(Boolean).join(' ')
    if (named !== null && text !== raw) this.parts.add(normalise(text))
    // After `(` no line starts, so that `:(){` stays readable; the next name begins its own line anyway.
    const stop = end === '(' || end === ')' ? end : `${end}\n`
    context.plain += `${text} ${stop}`
    // The whole text holds these already, but where it is inside quotes its lines are gone from it.
    if (level > 0) for (const text of heredocs) context.plain += `${text}\n`
    context.bare += `${bare.join(' ')} ${stop}`
  }

  /** The place of the word that names the program. -1: there is none. */
  private nameAt(words: readonly Word[], level: number): number {
    let wrapper: string | null = null
    let ahead = 0
    let options = true
    for (let at = 0; at < words.length; at += 1) {
      const word = words[at]!
      const { value } = word
      if (wrapper === null) {
        if (RESERVED.has(word.raw)) continue
        if (word.raw === 'function') {
          at += 1
          continue
        }
        if (DATA_WORDS.has(word.raw)) return -1
      } else if (options && value === '--') {
        options = false
        continue
      } else if (options && value.startsWith('-')) {
        const { values, runsNothing } = WRAPPERS.get(wrapper)!
        const equals = value.indexOf('=')
        const option = equals < 0 ? value : value.slice(0, equals)
        if (wrapper === 'env' && (option === '--split-string' || value.startsWith('-S'))) {
          const first =
            equals >= 0 && option === '--split-string' ? value.slice(equals + 1) : value.slice(2)
          const rest = words.slice(at + 1).map((next) => next.value)
          this.read(
            (option === '--split-string' && equals < 0 ? rest : [first, ...rest]).join(' '),
            level + 1,
          )
          return -1
        }
        if (runsNothing?.has(option) || (wrapper === 'command' && /^-[a-z]*v/i.test(option)))
          return -1
        if (equals < 0 && values?.has(option)) at += 1
        continue
      }
      if (ahead > 0) {
        ahead -= 1
        continue
      }
      if (ASSIGNMENT.test(word.raw)) continue
      const { name } = programOf(value)
      if (WRAPPERS.has(name)) {
        wrapper = name
        ahead = WRAPPERS.get(name)!.words ?? 0
        options = true
        continue
      }
      if (word.unsure && !(word.raw === '[' || word.raw === '[[')) this.tooComplex = true
      return at
    }
    return -1
  }
}

const isOperatorWithTarget = (item: Command['items'][number]): boolean =>
  !isWord(item) && /[<>]/.test(item.op)

export function split(command: string): Split {
  const splitter = new Splitter()
  let text = command
  try {
    const { quotedBreaks } = splitter.read(command, 0)
    if (quotedBreaks.length > 0) {
      const places = new Set(quotedBreaks)
      text = command.replace(/\n/g, (_, at: number) => (places.has(at) ? ' ' : '\n'))
    }
  } catch (error) {
    if (!(error instanceof TooDeep)) throw error
    splitter.broken = true
    splitter.parts.add(command)
  }
  return {
    parts: [...splitter.parts],
    contexts: splitter.contexts,
    text,
    tooComplex: splitter.tooComplex || splitter.broken,
    broken: splitter.broken,
  }
}
