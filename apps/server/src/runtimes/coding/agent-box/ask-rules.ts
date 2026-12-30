import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { AskReason } from '../asks/ask-session.ts'
import { mainOf } from '../long-work/rules-files.ts'

// Rules under `permissions.ask`, for which a person looks each time. Claude Code doesn't always say that one of them asks: of a command
// with several parts it only says that a part does (AB-10), and in an ordinary turn it says nothing (AB-14). Both were tried with 2.1.358.
// So Score reads the rules itself. Where it can't be sure the card stays: one too many is better than a rule that is answered in silence.

const Settings = z.looseObject({
  permissions: z.looseObject({ ask: z.array(z.string()).default([]) }).optional(),
})

export interface RulePlaces {
  /** Where the command would run, and where the turn does. */
  folders: readonly string[]
  /** Where the person's own settings of the program are. */
  configDir: string
  /** What is set for the whole computer. A test has another place. */
  managed?: string
}

const isMissing = (error: unknown): boolean =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
/** A link that leads nowhere is there, and nobody can say to what. */
function isThere(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    return !isMissing(error)
  }
}

/** The rules of one file; null: they can't be read. */
function rulesIn(path: string): readonly string[] | null {
  if (!isThere(path)) return []
  try {
    return Settings.parse(JSON.parse(readFileSync(path, 'utf8'))).permissions?.ask ?? []
  } catch {
    return null
  }
}

/** The files beside the one for the whole computer; null: nobody can say which. */
function dropIns(folder: string): readonly string[] | null {
  if (!isThere(folder)) return []
  try {
    return readdirSync(folder)
      .filter((name) => name.endsWith('.json'))
      .map((name) => join(folder, name))
  } catch {
    return null
  }
}

/** Read for each question: a person may change them while the program works. Null: not all of them can be read. */
function allRules({ folders, configDir, managed = '/etc/claude-code' }: RulePlaces) {
  const beside = dropIns(join(managed, 'managed-settings.d'))
  if (beside === null) return null
  const places = folders.flatMap((folder) => [folder, mainOf(folder) ?? folder])
  const found = [
    join(managed, 'managed-settings.json'),
    ...beside,
    // The last one is what an organisation sends.
    ...['settings.json', 'remote-settings.json'].map((name) => join(configDir, name)),
    ...places.flatMap((place) =>
      ['settings.json', 'settings.local.json'].map((name) => join(place, '.claude', name)),
    ),
  ].map(rulesIn)
  return found.some((rules) => rules === null) ? null : found.flatMap((rules) => rules ?? [])
}

const RUN = ['Bash', 'Monitor']
/** Claude Code holds a rule for these against the files that a command names, too. */
const FILES = ['Read', 'Edit', 'Write', 'NotebookEdit', 'Glob', 'Grep']

/** The tool that a rule is for, and what stands in its brackets. Null: it isn't written as a rule. */
function partsOf(rule: string): { isFor(tools: string[]): boolean; of: string } | null {
  const [, tool, of = ''] = /^([^()]*)(?:\((.*)\))?$/s.exec(rule.trim()) ?? []
  if (tool === undefined) return null
  const name = new RegExp(`^${tool.replace(/[^\w*]/g, '\\$&').replaceAll('*', '.*')}$`)
  return { isFor: (tools) => tools.some((one) => name.test(one)), of }
}
const isForCommands = (rule: string): boolean => partsOf(rule)?.isFor(RUN) ?? true

/** Without what a shell takes away before it reads the words. */
const plain = (text: string): string => text.replaceAll('\\\n', '').replace(/["'\\]/g, '')
/** `$'\x67it'` is `git`, and so may be `$X`: Claude Code fills in what the command itself sets before it compares (AB-16). */
const isWrittenOddly = (command: string): boolean => /\$'[^']*\\|\$[\w{@*]/.test(command)

/**
 * Whether the words of the rule stand in the command, in their order. Claude Code leaves things out before it compares (variables in front,
 * `timeout 5`, `2>/dev/null`) and takes the parts one by one; whatever it leaves out, the words of the rule are still there.
 */
function mayBeNamed(of: string, command: string): boolean {
  // `Bash(run_in_background:true)` is about another field than the command.
  if (/^\w+:(?!\*$)/.test(of)) return true
  const words = plain(of.replace(/:\*$/, ' '))
    .split(/[\s*]+/)
    .filter(Boolean)
  const text = plain(command)
  let from = 0
  return words.every((word) => {
    const at = text.indexOf(word, from)
    from = at + word.length
    return at >= 0
  })
}

/** Whether the command names a part of the rule's path, or files by a pattern. */
function mayReach(of: string, command: string): boolean {
  const names = of.split(/[/\\\s*?[\]{}!~]+/).filter((name) => /\w/.test(name))
  const text = plain(command)
  return names.length === 0 || /[*?[{]/.test(text) || names.some((name) => text.includes(name))
}

function mayMatch(rule: string, command: string): boolean {
  const parts = partsOf(rule)
  if (!parts) return /Bash|Monitor|\*/.test(rule)
  if (parts.isFor(RUN)) return isWrittenOddly(command) || mayBeNamed(parts.of, command)
  return parts.isFor(FILES) && (isWrittenOddly(command) || mayReach(parts.of, command))
}

/** The rule that may ask about this command, as the program itself would name it; null: none does. */
export function askingRule(command: string, places: RulePlaces): AskReason | null {
  const rules = allRules(places)
  if (rules === null) return { kind: 'unknown', words: null }
  const words = rules.find((rule) => mayMatch(rule, command))
  return words === undefined ? null : { kind: 'rule', words }
}

/** The same where the program said that a part of the command asks: then any rule for commands may be why. */
export function mayAskByRule(command: string, places: RulePlaces): boolean {
  const rules = allRules(places)
  return rules === null || rules.some((rule) => isForCommands(rule) || mayMatch(rule, command))
}
