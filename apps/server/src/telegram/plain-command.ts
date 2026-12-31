import { checkCommand } from '../domain/engine/command-check/check.ts'
import { normalise } from '../domain/engine/command-check/normalise.ts'
import { TOO_COMPLEX } from '../domain/engine/command-check/score-patterns.ts'
import { split, type Simple } from '../domain/engine/command-check/split.ts'
import { programOf, type Word } from '../domain/engine/command-check/words.ts'
import { isDevice, isStarted, runsWhatItWrote, touchesStarted } from './plain-files.ts'
import { bare, calculates, isOddTest } from './plain-numbers.ts'
import { hidesTarget, isLost } from './plain-places.ts'
import {
  AFTER_XARGS,
  BUILTINS,
  decodes,
  handsOn,
  isMessage,
  onlyReads,
  RIGHTS,
  startsNothing,
  STARTS_OTHERS,
  takesAnything,
} from '../domain/engine/command-check/plain-programs.ts'

// Whether a command may be answered from a phone (RT.U5-2, 5): only when its text says what runs. So Score has to read it to its
// end and know each program that it starts, and nothing that decides what runs may stand in a variable, a pipe, a file, an
// encoded text or letters that look like others. Whatever isn't sure is answered in Score: a refusal too many costs a walk.

const PLAIN = /^(?:[a-z0-9_][\w.+-]*|\[|\[\[|:)$/
const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/
/** The only variables that may be set, before a command: they name no program and no file. */
const HARMLESS = /^(?:CI|NODE_ENV|PORT)=[A-Za-z0-9_-]+$/
/** A variable of a script. The shell and other programs have theirs in capitals, but for these. */
const OWN_NAME =
  /^(?!(?:path|fpath|cdpath|manpath|mailpath|module_path|prompt|\w+_proxy)$)[a-z_][a-z0-9_]*$/
/** A program that the system has, by its name or by its whole path. */
const SYSTEM = /^(?:[^/]*|\/(?:usr\/(?:local\/)?)?s?bin\/[^/]*)$/
/** `$'\x73udo'`, and what printf and some echos make of `\163`. */
const ESCAPED_WORD = /\$'(?:[^'\\]|\\[^xuU0-7cC])*\\[xuU0-7cC]/
const ESCAPED_TEXT = /\\(?:x[0-9a-f]|[0-7]|u|c)/i
/** `${PATH:=x}`, `$[…]`, `exec {fd}>x`: a variable is set where nobody looks for it. */
const SETS = /\$\{!?\w+(?:\[[^\]]*\])?:?=|\$\[|(?:^|\s)\{\w+\}[<>]/
/** `PATH=1`, `x[1]+=1`, `x++`, wherever one begins. */
const CHANGED = /(?=[A-Za-z_]\d*(?:\[[^\]]*\])?\s*(?:[-+*/%&|^]|<<|>>)?=(?!=)|\+\+|--)/g
/**
 * `$((PATH=1))`: one of them behind `((`, with no `)` between. As one expression it took the cube of the length: half a second for
 * 1,400 signs (PA-5).
 */
export function setsInFormula(text: string): boolean {
  if (!text.includes('((')) return false
  for (const { index } of text.matchAll(CHANGED)) {
    const open = text.indexOf('((', index > 0 ? text.lastIndexOf(')', index - 1) + 1 : 0)
    if (open >= 0 && open + 2 <= index) return true
  }
  return false
}

// eslint-disable-next-line no-control-regex -- the letters of every keyboard
const isAscii = (text: string) => /^[\x00-\x7f]*$/.test(text)
/** The shell puts something else in its place. */
const changes = ({ raw, expands, hides }: Word) =>
  expands || hides || /[*?[{]/.test(bare(raw)) || raw.includes('{}')

const isListed = (name: string) => RIGHTS.has(name) || STARTS_OTHERS.has(name)

/** `for f in …`, `case … in`, `fi`: no program, but maybe a variable with a name. */
function isPlainWord({ tokens }: Simple): boolean {
  const at = tokens.findIndex(({ raw }) => raw === 'for' || raw === 'select' || raw === 'case')
  if (at < 0) return true
  if (tokens[at]!.raw === 'select') return false
  return (
    (tokens[at]!.raw === 'case' || OWN_NAME.test(tokens[at + 1]?.raw ?? '')) &&
    // `for a in s{udo,}`.
    !tokens.slice(at).some(({ raw }) => /\{/.test(bare(raw)))
  )
}

function isPlain(command: Simple): boolean {
  const { words, tokens, program, wrappers, targets, fed, feeds, level } = command
  const names = words.map((word) => programOf(word))
  // Also as a word of another one, that may start it: `anything sudo ls`.
  if (names.some(({ name }) => isListed(name))) return false
  const before = program < 0 ? words : words.slice(0, program)
  // `PAGER=x git log`: a program named by a variable.
  // `env PA''TH=./x ls` too.
  const start = program < 0 ? 0 : (wrappers[0] ?? program)
  if (words.slice(0, before.length + 1).some((word, at) => ASSIGNMENT.test(word) && !(at < start && HARMLESS.test(tokens[at]!.raw)))) return false // prettier-ignore
  // `env -C $X ./run`.
  if (program >= 0 && tokens.slice(0, program).some(({ expands, hides }) => expands || hides)) return false // prettier-ignore
  if (tokens.some(({ raw }) => ESCAPED_WORD.test(raw))) return false
  if (targets.some(({ op, word }) => isOddTarget(op, word))) return false
  const overXargs = wrappers.some((at) => names[at]!.name === 'xargs')
  // `xargs -I X X`: the program comes from what is read.
  if (overXargs && before.some((word) => /^(?:-[iI]|--replace)/.test(word))) return false
  const own = program < 0 ? [] : tokens.slice(program + 1)
  if (!tokens.every((token, at) => isAscii(token.value) || saysOnly(names[program]?.name, token, own, at - program - 1))) return false // prettier-ignore
  if (program < 0) return isPlainWord(command)

  const { name, rest } = names[program]!
  if (rest !== '' || !PLAIN.test(name) || BUILTINS.has(name)) return false
  // `./*/run`, `$DIR/run`.
  if (name !== '[' && name !== '[[' && changes(tokens[program]!)) return false
  const isSystem = SYSTEM.test(words[program]!)
  if (overXargs && !(isSystem && AFTER_XARGS.has(name))) return false
  const args = words.slice(program + 1)
  if (handsOn(name, args) || hidesTarget(name, own, overXargs)) return false
  if (/^(?:\[|test)$/.test(name) && isOddTest(own)) return false
  if (name === 'read') return args.every((arg) => /^-[a-z]+$/.test(arg) || OWN_NAME.test(arg))
  if (/^(?:echo|printf)$/.test(name) && args.some((arg) => ESCAPED_TEXT.test(arg))) return false
  if (decodes(name, args) && (feeds || level > 0 || args.some((arg) => /^-[a-z]*[ro]|^-+(?:rev|out)/.test(arg)))) return false // prettier-ignore
  if (touchesStarted(name, own)) return false
  if (isSystem && takesAnything(name)) return onlyReads(name) || !args.some(isDevice)
  // What it is given may say what it starts: every word is one that can be read, and nothing comes over a pipe.
  if (args.some(isDevice)) return false
  if (own.some((word, at) => changes(word) && !(name === 'git' && isMessage(own, at)) && !(name === 'find' && word.raw === '{}'))) return false // prettier-ignore
  return (isSystem && startsNothing(name)) || !(fed || targets.some(({ op }) => op === '<' || op === '<>')) // prettier-ignore
}

/** Words that are only shown: in quotes after echo, or the message of a commit. */
const saysOnly = (name: string | undefined, { raw }: Word, own: readonly Word[], at: number) =>
  at >= 0 &&
  (((name === 'echo' || name === 'printf') && /^["']/.test(raw)) ||
    (name === 'git' && isMessage(own, at)))

function isOddTarget(op: string, word: Word): boolean {
  if (!isAscii(word.value) || ESCAPED_WORD.test(word.raw)) return true
  if (!op.includes('>')) return false
  return changes(word) || isStarted(word.value) || isDevice(word.value)
}

/**
 * Whether a text of any kind names a program that takes other rights. JSON writes a backslash twice and a line break as `\n`, so
 * it is also read without them.
 */
export const namesRights = (text: string): boolean =>
  [text, text.replace(/\\+[nrt]/g, ' '), text.replaceAll('\\', '')].some((one) =>
    normalise(one)
      .split(/[^\w.+-]+/)
      .some((word) => RIGHTS.has(word.toLowerCase())),
  )

export function isPlainCommand(command: string): boolean {
  const check = checkCommand(command)
  if (check.kind === 'blocked') return false
  if (check.kind === 'match' && (check.partial || check.keys.includes(TOO_COMPLEX))) return false
  if (SETS.test(command) || setsInFormula(command) || namesRights(command)) return false
  const { commands } = split(command)
  if (calculates(command, commands)) return false
  if (commands.length === 0 || !commands.every(isPlain)) return false
  const all = commands.map((one) => {
    const word = one.program < 0 ? null : one.words[one.program]!
    return {
      command: one,
      name: word === null ? null : programOf(word).name,
      isFile: word !== null && !SYSTEM.test(word),
      args: one.program < 0 ? [] : one.words.slice(one.program + 1),
    }
  })
  const writesFile = commands.some(({ targets }) =>
    targets.some(({ op, word }) => op.includes('>') && !/^(?:\/dev\/null|\d+|-)$/.test(word.value)),
  )
  // `{ base64 -d x; } > y`, `(rev x) | tee y`: the bracket may stand between them.
  const reads = ({ name, args }: (typeof all)[number]) => name !== null && decodes(name, args)
  if (all.some(reads) && (writesFile || all.some((one) => one.command.fed && !reads(one)))) return false // prettier-ignore
  return !isLost(all) && !runsWhatItWrote(all)
}
