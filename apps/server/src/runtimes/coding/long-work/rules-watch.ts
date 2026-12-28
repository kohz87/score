import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, type Stats } from 'node:fs'
import { delimiter, dirname, extname, join, resolve } from 'node:path'
import { follow, isProgram } from './rules-follow.ts'

// The files a folder's own check is made of (decision 245): what its command names, the whole folder of a script it names, and
// what such a script brings in or names elsewhere, from file to file (rules-follow.ts). A light look, no reader of programs: it
// can't see everything, and the page and the card say so. Paths and digests leave this file, never what is in one.

export const MAX_BYTES = 1024 * 1024
const MOST = 2_000
const DEEP = 8
/** Another program there has come with the system. */
const SYSTEM = /^\/(?:usr|bin|sbin|lib|lib64|opt|nix|snap|etc|dev|proc|sys|run)(?:\/|$)/
/** A cache of Python, and a log: a check writes both itself. */
const OWN_NOTES = /^__pycache__$|\.(?:log|pyc)$/
/** They run what a file of their own says. */
const RUNNERS: Record<string, readonly string[]> = {
  ...{ npm: ['package.json'], pnpm: ['package.json'], yarn: ['package.json'] },
  ...{ npx: ['package.json'], bun: ['package.json'], bunx: ['package.json'] },
  ...{ make: ['Makefile', 'makefile'], just: ['justfile'], uv: ['pyproject.toml'], uvx: [] },
  ...{ poetry: ['pyproject.toml'], pipx: [], docker: [], ssh: [], curl: [] },
}

const statOf = (path: string): Stats | null => {
  try {
    return statSync(path)
  } catch {
    return null
  }
}
const isFile = (path: string) => statOf(path)?.isFile() === true
const isFolder = (path: string) => statOf(path)?.isDirectory() === true

const known = new Map<string, { at: string; digest: string }>()
/** The same file has the same one. Nothing is read of a file of secrets, or of a big one such as Python itself. */
export function digest(path: string): string {
  const stat = statOf(path)
  if (!stat?.isFile()) return 'none'
  const at = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
  if (stat.size > MAX_BYTES || /(?:^|\/)\.env[^/]*$/.test(path)) return at
  const before = known.get(path)
  if (before?.at === at) return before.digest
  try {
    const made = createHash('sha256').update(readFileSync(path)).digest('hex')
    if (known.size > 20_000) known.clear()
    known.set(path, { at, digest: made })
    return made
  } catch {
    return 'none'
  }
}

/** The words of a line for a shell, as it reads them; a word that is itself a line is taken apart too. */
function wordsOf(line: string, deep = 0): string[] {
  const words: string[] = []
  let [word, open, quote] = ['', false, '']
  const end = () => {
    if (open) words.push(word)
    ;[word, open] = ['', false]
  }
  for (let at = 0; at < line.length; at += 1) {
    const sign = line[at]!
    if (quote) {
      if (sign === quote) quote = ''
      else if (sign === '\\' && quote === '"' && /["\\$`]/.test(line[at + 1] ?? ''))
        word += line[(at += 1)]!
      else word += sign
    } else if (sign === '"' || sign === "'") [quote, open] = [sign, true]
    else if (sign === '\\') [word, open] = [word + (line[(at += 1)] ?? ''), true]
    else if (/[\s;|&<>()`]/.test(sign)) end()
    else [word, open] = [word + sign, true]
  }
  end()
  const inner = (one: string) => (deep < 3 && /\s/.test(one) ? wordsOf(one, deep + 1) : [])
  return words.flatMap((one) => [one, ...inner(one)])
}

export interface Watched {
  /** By its full path. */
  files: Map<string, string>
  /** The files that the command itself names, in their order. */
  named: string[]
  /** What Score can't follow, in words. */
  unseen: string[]
}

/** `line`: a check's command. `folder`: the real folder of the project, where it starts. */
export function watch(line: string, folder: string, env: Record<string, string>): Watched {
  const found: Watched = { files: new Map(), named: [], unseen: [] }
  const all: Record<string, string> = { ...env, CLAUDE_PROJECT_DIR: folder }
  const home = env['HOME'] ? resolve(env['HOME']) : null
  const fill = (text: string) =>
    text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (one, a?: string, b?: string) => all[a ?? b!] ?? one)
  const open = fill(line)
  if (/\$\(|`|\$\{?[A-Za-z_]/.test(open))
    found.unseen.push('a part of its command is only known when it runs')

  /** A project, a home or what is above them: too much to belong to one check. */
  const wide = (path: string) =>
    [folder, ...(home ? [home, join(home, '.local', 'bin'), join(home, 'bin')] : [])].some(
      (one) => one === path || one.startsWith(path === '/' ? path : `${path}/`),
    )
  const add = (path: string) => found.files.set(path, digest(path))

  const seen = new Set<string>()
  const walk = (at: string, deep: number) => {
    let real
    let names
    try {
      real = realpathSync(at)
      if (seen.has(real)) return
      seen.add(real)
      names = readdirSync(at).sort()
    } catch {
      found.unseen.push(`${at} can’t be read`)
      return
    }
    for (const name of names) {
      const path = join(at, name)
      if (OWN_NOTES.test(name) || name === '.git') continue
      if (isFile(path)) {
        if (found.files.size >= MOST) {
          found.unseen.push(`${at} has too many files`)
          return
        }
        add(path)
      } else if (isFolder(path)) {
        const real = realpathSync(path)
        if (
          name === 'node_modules' ||
          deep >= DEEP ||
          wide(real) ||
          SYSTEM.test(real) ||
          existsSync(join(path, '.git'))
        )
          found.unseen.push(`${path} isn’t looked at`)
        else walk(path, deep + 1)
      }
    }
  }
  const around = (path: string) => {
    const place = dirname(path)
    if (!wide(place)) return walk(place, 0)
    const kind = extname(path)
    found.unseen.push(`it stands in ${place}, beside much else`)
    try {
      for (const name of readdirSync(place).sort().slice(0, MOST))
        if (kind !== '' && extname(name) === kind && isFile(join(place, name)))
          add(join(place, name))
    } catch {
      found.unseen.push(`${place} can’t be read`)
    }
  }
  const take = (path: string) => {
    if (SYSTEM.test(path) || found.files.has(path)) return
    add(path)
    // Of Node or Python itself, what stands beside it isn't the check's.
    if (!isProgram(path)) around(path)
  }

  const words = wordsOf(open).map((word) =>
    home && /^~(?:\/|$)/.test(word) ? home + word.slice(1) : word,
  )
  const places = [folder]
  words.forEach((word, at) => {
    if (words[at - 1] === 'cd') places.push(resolve(places.at(-1)!, word))
  })
  const scripts: string[] = []
  words.forEach((word, at) => {
    const own = /^-{0,2}\w[\w-]*=(.+)$/.exec(word)?.[1]
    const module = words[at - 1] === '-m' ? word.replaceAll('.', '/') : null
    const ways = [word, ...(own ? [own] : []), ...(module ? [module, `${module}.py`] : [])]
    let hit = false
    for (const place of places)
      for (const way of ways) {
        if (way === '' || way === '.' || words[at - 1] === 'cd') continue
        const path = resolve(place, way)
        if (isFile(path)) {
          hit = true
          if (!found.named.includes(path)) found.named.push(path)
          if (!SYSTEM.test(path)) scripts.push(path)
        } else if (isFolder(path) && !SYSTEM.test(path)) {
          if (wide(path)) continue
          hit = true
          walk(path, 0)
        }
      }
    if (hit || word.includes('/') || !/^[\w.-]+$/.test(word)) return
    // By its name alone: what the shell finds.
    const path = (env['PATH'] ?? '')
      .split(delimiter)
      .filter((one) => one.startsWith('/'))
      .map((one) => join(one, word))
      .find(isFile)
    if (path && !SYSTEM.test(path)) {
      add(path)
      if (!/^(?:node|python[\d.]*|deno|bun)$/.test(word) && (statOf(path)?.size ?? 0) <= MAX_BYTES)
        found.unseen.push(`${word} may use more than its own file`)
    }
    const runs = path ? RUNNERS[word] : undefined
    if (runs) {
      for (const name of runs)
        for (const one of places) if (isFile(join(one, name))) add(join(one, name))
      found.unseen.push(`${word} starts something else`)
    }
  })
  for (const path of scripts) take(path)

  // What they bring in, from file to file. A folder of such a file isn't the check's own: only what looks like its lists.
  const set = Object.fromEntries(
    words.flatMap((word) => {
      const [, name = '', value = ''] = /^(PYTHONPATH)=(.*)$/.exec(word) ?? []
      return name === '' ? [] : [[name, value]]
    }),
  )
  const followed = follow([...new Set(scripts)], { folder, env: { ...env, ...set } })
  for (const why of followed.unseen) found.unseen.push(why)
  for (const path of followed.files) {
    if (SYSTEM.test(path) || found.files.has(path)) continue
    add(path)
    const place = dirname(path)
    if (wide(place)) continue
    for (const name of readdirSync(place).sort().slice(0, MOST))
      if (/\.(?:json|toml|ya?ml|txt|cfg|ini)$/.test(name) && isFile(join(place, name)))
        add(join(place, name))
  }

  // What they name elsewhere in full.
  for (const script of new Set([...scripts, ...followed.files])) {
    const stat = statOf(script)
    if (!stat || stat.size > MAX_BYTES) continue
    let text
    try {
      text = fill(readFileSync(script, 'utf8'))
    } catch {
      continue
    }
    for (const [named] of text.matchAll(/(?:~|\.\.)?\/[\w@%+./-]+/g)) {
      const path =
        named.startsWith('~') && home ? join(home, named.slice(1)) : resolve(dirname(script), named)
      if (!SYSTEM.test(path) && isFile(path) && !found.files.has(path)) add(path)
    }
  }
  found.unseen = [...new Set(found.unseen)]
  return found
}
