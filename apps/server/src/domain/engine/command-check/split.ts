import {
  carriedBy,
  DATA_WORDS,
  findCommands,
  gitOptions,
  RESERVED,
  takesNext,
  WRAPPERS,
} from './carriers.ts'
import { normalise } from './normalise.ts'
import { MAX_LEVELS, Reader, type Findings } from './reader.ts'
import { isWord, programOf, shown, TooDeep, type Command, type Word } from './words.ts'

const MAX_COMMANDS = 200
/** `sudo env nice …`: more of them than this in one command is no command people write. */
const MAX_WRAPPERS = 5

/** The commands of one place (the text itself, a `$(…)`, the text of `bash -c`), each with its name at the start of a line. */
export interface Context {
  /** Without needless quotes, paths before the names, and wrappers such as `sudo`. */
  plain: string
  /** The same, without what is quoted. */
  bare: string
  /** Like `plain`, with nothing between a pipe and the program after it. Empty: `plain` has nothing there either. */
  direct: string
}

/** One program as it is started, word by word, for who asks what it does. */
export interface Program {
  /** Null: only assignments, words such as `for`, or a wrapper with nothing behind it. */
  name: string | null
  /** The name as written: `./deploy` is another program than `deploy`. */
  path: string
  args: string[]
  /** Assignments, and wrappers with their options. */
  before: string[]
  /** Where words of it go to or come from: `> a.txt`. */
  files: { op: string; name: string }[]
}

/** A simple command as the shell takes it apart. */
export interface Simple {
  words: readonly string[]
  /** The same words, with how they were written. */
  tokens: readonly Word[]
  /** What `>`, `<` and the like lead to; the text of a heredoc or its end is left out. */
  targets: readonly { op: string; word: Word }[]
  /** It reads what another one says, or a text in the command. */
  fed: boolean
  /** Another one reads what it says. */
  feeds: boolean
  /** 0: the text itself. More: inside of `$(…)`, `sh -c`, `find -exec` and the like. */
  level: number
  /** The place of the program, and of the wrappers before it. -1: Score sees no program. */
  program: number
  wrappers: readonly number[]
}

export interface Split {
  /** Every simple command: as written, and as `name words` where that differs. */
  parts: string[]
  contexts: Context[]
  /** Those inside a substitution, a wrapper or the text of `bash -c` too. */
  programs: Program[]
  commands: readonly Simple[]
  /** The command, with the line breaks inside quotes as spaces. */
  text: string
  /** A person has to look: Score can't tell what this runs. */
  tooComplex: boolean
  /** The reading stopped or went wrong, so `parts` and `contexts` may miss something. */
  broken: boolean
}

const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/

class Splitter implements Findings {
  readonly parts = new Set<string>()
  readonly contexts: Context[] = []
  readonly programs: Program[] = []
  readonly commands: Simple[] = []
  broken = false
  tooComplex = false
  private count = 0

  read(text: string, level: number): Reader {
    const reader = new Reader(text, this, level)
    this.found(reader.commands(), level)
    return reader
  }

  found(commands: Command[], level: number): void {
    const context: Context = { plain: '', bare: '', direct: '' }
    this.contexts.push(context)
    let wrapped = false
    let piped = false
    for (const command of commands) {
      if (this.command(command, context, level, piped)) wrapped = true
      // `a | (b)`: the bracket stands between them.
      if (command.items.length > 0 || command.end !== '(') piped = /^\|&?$/.test(command.end)
    }
    if (!wrapped) context.direct = ''
  }

  /** Whether something may stand between a pipe and this program. */
  private command(command: Command, context: Context, level: number, piped: boolean): boolean {
    const { items, raw, end } = command
    if (raw) {
      this.parts.add(raw)
      this.count += 1
      if (this.count > MAX_COMMANDS) this.tooComplex = true
    }
    const words = items.filter(
      (item, at): item is Word => isWord(item) && !(at > 0 && isOperatorWithTarget(items[at - 1]!)),
    )
    // The words before `)` in a `case` are patterns.
    const wrappers: number[] = []
    const name = end === ')' ? -1 : this.nameAt(words, level, wrappers, command.compared === true)
    if (words.length > 0 || targetsOf(items).length > 0)
      this.commands.push({
        ...{
          words: words.map(({ value }) => value),
          tokens: words,
          program: name,
          wrappers,
          level,
        },
        ...{ targets: targetsOf(items), feeds: /^\|&?$/.test(end) },
        fed: piped || items.some((item) => !isWord(item) && item.op.startsWith('<<')),
      })
    const program = name < 0 ? null : programOf(words[name]!.value)
    const named = program?.name ?? null
    const args = name < 0 ? [] : words.slice(name + 1)
    if (items.length > 0 && end !== ')')
      this.programs.push({
        name: named,
        path: name < 0 ? '' : words[name]!.value,
        args: [
          ...(program?.rest.split(/\s+/).filter(Boolean) ?? []),
          ...args.map((word) => word.value),
        ],
        before: words.slice(0, name < 0 ? words.length : name).map((word) => word.value),
        files: items.flatMap((item, at) => {
          const target = items[at + 1]
          return !isWord(item) && /[<>]/.test(item.op) && target && isWord(target)
            ? [{ op: item.op, name: target.value }]
            : []
        }),
      })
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
    if (named === 'find')
      for (const [from, to] of findCommands(args.map((word) => word.value)))
        this.inner(args.slice(from, to), level + 1)
    const inner = new Set(wrappers.map((at) => words[at]!))
    let own: string[] = []
    const bare: string[] = []
    for (const item of items) {
      if (!isWord(item)) {
        // `>|` only says that a file may be overwritten.
        const op = item.op === '>|' ? '>' : item.op
        own.push(op)
        bare.push(op)
      } else if (name >= 0 && item === words[name]) {
        context.plain += `${own.join(' ')}\n`
        own = [program!.name + program!.rest]
        // `$(echo '> a')` as a name: its text is no part of this command.
        bare.push(
          item.hides && program!.rest ? shown(item, true) : `\n${program!.name}${program!.rest}`,
        )
      } else if (!skipped.has(item)) {
        // A wrapper starts a line too: in `xargs sudo -S` nothing else would find the `sudo`.
        const { name: wrapper, rest } = programOf(item.value)
        own.push(inner.has(item) ? `\n${wrapper}${rest}` : shown(item, false))
        bare.push(shown(item, true))
      }
    }
    const text = own.filter(Boolean).join(' ')
    if (named !== null && text !== raw) this.parts.add(normalise(text))
    // A rule may name the wrapper: `/usr/bin/sudo ls` is `sudo ls`.
    for (const at of wrappers) {
      const rest = words.slice(at + 1).map((word) => shown(word, false))
      this.parts.add(normalise([programOf(words[at]!.value).name, ...rest].join(' ')))
    }
    // After `(` no line starts, so that `:(){` stays readable; the next name begins its own line anyway.
    const stop = end === '(' || end === ')' ? end : `${end}\n`
    context.plain += `${text} ${stop}`
    // A bracket, `|&`, a wrapper or a variable before the shell would hide `| sh`.
    context.direct += `${text} ${end === '(' ? '' : end === '|&' ? '|\n' : stop}`
    // The whole text holds these already, but where it is inside quotes its lines are gone from it.
    if (level > 0) for (const text of heredocs) context.plain += `${text}\n`
    context.bare += `${bare.join(' ')} ${stop}`
    return name > 0 || end === '(' || end === '|&'
  }

  /** A command whose words were read already. */
  private inner(words: Word[], level: number): void {
    if (level > MAX_LEVELS) throw new TooDeep()
    const raw = words.map((word) => word.raw).join(' ')
    if (raw) this.found([{ items: words, raw, end: '' }], level)
  }

  /** The place of the word that names the program, and into `wrappers` those of the wrappers before it. -1: there is none. */
  private nameAt(
    words: readonly Word[],
    level: number,
    wrappers: number[],
    compared: boolean,
  ): number {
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
        const bundle = /^-[i0v]*S/.exec(value)?.[0].length
        if (wrapper === 'env' && (option === '--split-string' || bundle !== undefined)) {
          const first =
            equals >= 0 && option === '--split-string'
              ? value.slice(equals + 1)
              : value.slice(bundle)
          const rest = words.slice(at + 1).map((next) => next.value)
          this.read(
            (option === '--split-string' && equals < 0 ? rest : [first, ...rest]).join(' '),
            level + 1,
          )
          return -1
        }
        if (runsNothing?.has(option) || (wrapper === 'command' && /^-[a-z]*v/i.test(option)))
          return -1
        if (wrapper === 'flock' && ahead === 0 && /^(?:-c|--command)$/.test(option)) {
          // The text for a shell, as in `sh -c`.
          this.tooComplex = true
          this.read(equals < 0 ? (words[at + 1]?.value ?? '') : value.slice(equals + 1), level + 1)
          return -1
        }
        if (equals < 0 && takesNext(values, option)) at += 1
        continue
      }
      if (ahead > 0) {
        ahead -= 1
        continue
      }
      if (wrapper === 'watch') {
        // It joins its words and hands them to a shell.
        const text = words.slice(at).map((next) => next.value)
        this.read(text.join(' '), level + 1)
        return -1
      }
      if (ASSIGNMENT.test(word.raw)) continue
      const { name } = programOf(value)
      if (WRAPPERS.has(name)) {
        wrapper = name
        wrappers.push(at)
        if (wrappers.length > MAX_WRAPPERS) throw new TooDeep()
        ahead = WRAPPERS.get(name)!.words ?? 0
        options = true
        continue
      }
      if (word.unsure && !compared && !(word.raw === '[' || word.raw === '[['))
        this.tooComplex = true
      return at
    }
    // `… | xargs env`: the program itself comes from what is read.
    const names = wrappers.map((at) => programOf(words[at]!.value).name)
    if (names.includes('xargs') && names.at(-1) !== 'xargs') this.tooComplex = true
    return -1
  }
}

const isOperatorWithTarget = (item: Command['items'][number]): boolean =>
  !isWord(item) && /[<>]/.test(item.op)

const targetsOf = (items: Command['items']): Simple['targets'] =>
  items.flatMap((item, at) => {
    const next = items[at + 1]
    const leads = !isWord(item) && /[<>]/.test(item.op) && !item.op.startsWith('<<')
    return leads && next && isWord(next) ? [{ op: item.op, word: next }] : []
  })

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
    programs: splitter.programs,
    commands: splitter.commands,
    text,
    tooComplex: splitter.tooComplex || splitter.broken,
    broken: splitter.broken,
  }
}
