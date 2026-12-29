import { constants as C } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { IGNORE_MAX_BYTES, ignoreRules, type IgnoreChain } from '../../workspace/ignore-rules.ts'

// The person's own ignore list for all their projects (decision 258). The box's Git doesn't know it, and Git isn't started here, so
// Score reads the settings that name it, as text: nothing in them runs, and nothing else of them is kept or shown. What it can't
// be sure of it says.

export interface ConfigPlaces {
  /** The person's home folder. */
  home: string
  /** `XDG_CONFIG_HOME`; undefined: `~/.config`. */
  configHome?: string | undefined
  /** The settings for everybody on this computer; undefined: none. */
  system?: string | undefined
}
/** Lists that aren't in the folder's files. */
export interface PersonsLists {
  /** For all their projects. */
  global: IgnoreChain
  /** `info/exclude` of the folder's repository. The box's Git knows this one. */
  exclude: IgnoreChain
  /** False: there may be such a list, but Score can't tell what it says. */
  isSure: boolean
}

const CONFIG_MAX = 256 * 1024
const DEEP = 10
class Unsure extends Error {}

/** Null: there is none. A link is followed, as Git does: many keep these files in another place. */
async function textAt(file: string, most: number): Promise<Buffer | null> {
  let handle
  try {
    handle = await open(file, C.O_RDONLY | C.O_NONBLOCK)
    const info = await handle.stat()
    if (!info.isFile() || info.size > most) throw new Unsure()
    return await handle.readFile()
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
    throw new Unsure()
  } finally {
    await handle?.close()
  }
}

const SECTION = /^\s*\[\s*([\w.-]+)(?:\s+"(?:[^"\\]|\\.)*")?\s*\]/
const ENTRY = /^\s*([A-Za-z][\w-]*)\s*(?:=\s*(.*))?$/
const AFTER_BACKSLASH: Readonly<Record<string, string>> = { n: '\n', t: '\t', b: '\b', '"': '"', '\\': '\\' } // prettier-ignore
/** A value as Git reads it: quotes, signs after a backslash, and a remark at its end. */
function valueOf(raw: string): string {
  let [value, isQuoted, solid] = ['', false, 0]
  for (let at = 0; at < raw.length; at += 1) {
    const sign = raw[at]!
    if (sign === '"') {
      isQuoted = !isQuoted
      solid = value.length
    } else if (sign === '\\') {
      at += 1
      const next = AFTER_BACKSLASH[raw[at] ?? '']
      if (next === undefined) throw new Unsure()
      value += next
      solid = value.length
    } else if (!isQuoted && (sign === '#' || sign === ';')) break
    else {
      value += sign
      if (isQuoted || !/\s/.test(sign)) solid = value.length
    }
  }
  if (isQuoted) throw new Unsure()
  return value.slice(0, solid)
}

/** `beside`: where a name without a slash in front is; null: nobody can say. */
function placeOf(value: string, home: string, beside: string | null): string {
  if (value.startsWith('~/')) return path.join(home, value.slice(2))
  if (path.isAbsolute(value)) return value
  if (beside === null || /^[~%]/.test(value)) throw new Unsure()
  return path.join(beside, value)
}
/** The list that this file and those it takes in name last. Undefined: none. */
async function namedIn(file: string, home: string, deep = 0): Promise<string | undefined> {
  if (deep > DEEP) throw new Unsure()
  const text = (await textAt(file, CONFIG_MAX))?.toString('utf8').replace(/^\u{feff}/u, '')
  if (text === undefined) return undefined
  let section = ''
  let named: string | undefined
  for (const line of text.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
    const head = SECTION.exec(line)
    if (head) section = head[1]!.toLowerCase()
    const [, key = '', raw = ''] = ENTRY.exec(head ? line.slice(head[0].length) : line) ?? []
    const what = `${section}.${key.toLowerCase()}`
    if (what === 'core.excludesfile') named = valueOf(raw)
    if (what !== 'include.path' && what !== 'includeif.path') continue
    const its = await namedIn(placeOf(valueOf(raw), home, path.dirname(file)), home, deep + 1)
    // Whether that one counts depends on what only Git can say.
    if (its !== undefined && section === 'includeif') throw new Unsure()
    named = its ?? named
  }
  return named
}

const chainAt = async (file: string): Promise<IgnoreChain> => {
  const list = await textAt(file, IGNORE_MAX_BYTES)
  return list ? [{ above: 0, rules: ignoreRules(list) }] : []
}

/** `git`: the folder's own repository, when it has one. */
export async function personsLists(
  { home, configHome, system }: ConfigPlaces,
  git: string | null,
): Promise<PersonsLists> {
  const config = path.join(configHome || path.join(home, '.config'), 'git')
  const files = [system, path.join(config, 'config'), path.join(home, '.gitconfig'), git && path.join(git, 'config')] // prettier-ignore
  let isSure = true
  const orUnsure = (error: unknown): IgnoreChain => {
    if (!(error instanceof Unsure)) throw error
    isSure = false
    return []
  }
  const named = async (): Promise<IgnoreChain> => {
    let list: string | undefined
    for (const file of files) if (file) list = (await namedIn(file, home)) ?? list
    if (list === '') return []
    return chainAt(list === undefined ? path.join(config, 'ignore') : placeOf(list, home, null))
  }
  const global = await named().catch(orUnsure)
  const exclude = git ? await chainAt(path.join(git, 'info', 'exclude')).catch(orUnsure) : []
  return { global, exclude, isSure }
}
