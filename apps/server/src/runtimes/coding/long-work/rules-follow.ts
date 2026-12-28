import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'

// What a script of a check brings in (decision 245): the imports of Python and Node, what a shell script reads or starts, and
// the files it names. It reads the text and runs nothing, so it finds too much rather than too little: a module is looked for in
// every folder that the text could mean. What it can't find it says.

const MOST = 300
const TEXT_MAX = 512 * 1024

/** Whether it is a program for the machine, and no text. */
export const isProgram = (path: string): boolean => {
  const at = openSync(path, 'r')
  try {
    const start = Buffer.alloc(256)
    return start.subarray(0, readSync(at, start)).includes(0)
  } finally {
    closeSync(at)
  }
}
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true
const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true

const PYTHON = new Set(
  `__future__ abc argparse array ast asyncio atexit base64 bdb binascii bisect builtins bz2 calendar cmath cmd code codecs
  codeop collections colorsys concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime
  dbm decimal difflib dis doctest email encodings enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib
  functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http imaplib importlib inspect io ipaddress
  itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap multiprocessing netrc numbers opcode
  operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty
  pwd py_compile pydoc queue quopri random re readline reprlib resource runpy sched secrets select selectors shelve shlex shutil
  signal site smtplib socket socketserver sqlite3 ssl stat statistics string stringprep struct subprocess symtable sys sysconfig
  syslog tarfile tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty
  types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser xml xmlrpc zipapp zipfile zipimport zlib
  zoneinfo`.split(/\s+/),
)
const NODE = new Set(builtinModules)

/** Python and shell share a sign for what is only a remark; Node has its own. */
const withoutRemarks = (text: string, node: boolean) =>
  text.replace(node ? /^[ \t]*\/\/.*$/gm : /^[ \t]*#.*$/gm, '')
const literalsOf = (line: string): string[] =>
  [...line.matchAll(/'([^'\n]*)'|"([^"\n]*)"|\`([^`\n]*)`/g)].map(
    (one) => one[1] ?? one[2] ?? one[3] ?? '',
  )
/** Parts of a path beside each other, as in `join(here, "..", "lib")` and `here / "lib" / "x.json"`: each run of them. */
function runsOf(line: string): string[] {
  const parts = literalsOf(line.replaceAll('os.pardir', '".."'))
    .map((part) => part.replace(/\$\{[^}]*\}/g, '').replace(/^\/+/, ''))
    .filter((part) => /^[\w@%+./ -]{1,200}$/.test(part))
    .slice(0, 8)
  return parts.flatMap((_, from) =>
    parts.slice(from).map((_, more) => parts.slice(from, from + more + 1).join('/')),
  )
}
/** Something is opened, started or brought in here. */
const OPENS =
  /\b(?:open|\w*read\w*|\w*load\w*|require|import\w*|source|resolve|join|Path|URL|run\w*|spawn\w*|exec\w*|call|Popen|system|check_\w+)\s*\(|\/\s*["']/i

export interface Followed {
  /** Files that belong to the check, in full. */
  files: string[]
  /** What was brought in and not found, in words. */
  unseen: string[]
}

/** From one file of a check to the next. `folder`: the project, where a check starts. */
export function follow(
  scripts: readonly string[],
  at: { folder: string; env: Record<string, string>; most?: number },
): Followed {
  const { folder, env, most = MOST } = at
  const home = env['HOME'] ? resolve(env['HOME']) : null
  const files = new Set<string>()
  const unseen = new Set<string>()
  const queue = [...scripts]
  const done = new Set<string>()
  /** Where Python looks beside the folders that a script itself could mean. */
  const python = new Set(
    (env['PYTHONPATH'] ?? '').split(delimiter).filter(Boolean).map((one) => resolve(folder, one)), // prettier-ignore
  )

  /** The folder of a file and those above it, as far as the project goes, or three steps. */
  const above = (path: string): string[] => {
    const all = [dirname(path)]
    const inside = path.startsWith(`${folder}/`)
    while (inside ? all.at(-1) !== folder : all.length < 4 && all.at(-1) !== '/')
      all.push(dirname(all.at(-1)!))
    return all
  }
  const take = (path: string): boolean => {
    if (!isFile(path)) return false
    files.add(path)
    queue.push(path)
    return true
  }

  const pythonModule = (name: string, places: readonly string[]): boolean => {
    const parts = name.split('.')
    for (const place of places) {
      const path = join(place, ...parts)
      let hit = false
      for (const one of [
        `${path}.py`,
        `${path}.pyi`,
        join(path, '__init__.py'),
        join(path, '__main__.py'),
      ])
        if (take(one)) hit = true
      // The packages around it run too.
      if (hit) parts.forEach((_, n) => take(join(place, ...parts.slice(0, n), '__init__.py')))
      if (hit) return true
    }
    return false
  }
  const readPython = (path: string, text: string) => {
    const lines = text.split('\n')
    const near = above(path)
    for (const line of lines)
      if (/sys\s*\.\s*path|addsitedir|Path|dirname|join|\bpath\b/i.test(line))
        for (const run of [...runsOf(line), ...literalsOf(line)])
          for (const base of [...near, ...(home ? [home] : [])]) {
            const place = isAbsolute(run) ? run : resolve(base, run)
            if (run !== '' && python.size < 100 && isFolder(place)) python.add(place)
          }
    const places = [...near, folder, ...python]
    const look = (name: string) => {
      const top = name.split('.')[0]!
      // A folder of the project that happens to have the name of a module of Python isn't it.
      if (!pythonModule(name, places) && !PYTHON.has(top) && !name.includes('.'))
        unseen.add(`the Python module ${top}`)
      return name
    }
    for (const [, dots = '', name = '', many, one = ''] of text.matchAll(
      /(?:^|[;:])[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]*(?:\(([^)]*)\)|([^\n#;]*))/gm,
    )) {
      const parts = (many ?? one)
        .replace(/#[^\n]*/g, '')
        .split(',')
        .map((part) => part.trim().split(/\s+/)[0]!)
        .filter((part) => /^\w+$/.test(part))
      if (dots !== '') {
        const from = resolve(dirname(path), ...Array<string>(dots.length - 1).fill('..'))
        const own = name === '' ? [] : [name]
        for (const part of [...own, ...parts.map((part) => [...own, part].join('.'))])
          pythonModule(part, [from])
        take(join(from, '__init__.py'))
        continue
      }
      const found = pythonModule(name, places)
      const below = parts.map((part) => pythonModule(`${name}.${part}`, places))
      const top = name.split('.')[0]!
      if (!found && !below.includes(true) && !PYTHON.has(top))
        unseen.add(`the Python module ${top}`)
    }
    for (const [, names = ''] of text.matchAll(/(?:^|[;:])[ \t]*import[ \t]+([^\n#;]+)/gm))
      for (const name of names.split(',').map((one) => one.trim().split(/\s+/)[0]!))
        if (/^[\w.]+$/.test(name)) look(name)
    for (const [, name = ''] of text.matchAll(
      /(?:import_module|__import__|run_module)\(\s*['"]([\w.]+)['"]/g,
    ))
      look(name)
  }

  const nodeFile = (path: string): boolean =>
    take(path) ||
    ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.json', '.node'].some((end) =>
      take(`${path}${end}`),
    ) ||
    ['index.js', 'index.mjs', 'index.cjs', 'index.ts', 'index.json'].some((name) =>
      take(join(path, name)),
    )
  const readNode = (path: string, text: string) => {
    const here = dirname(path)
    for (const [, name = ''] of text.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire(?:\.resolve)?\s*\(\s*)['"`]([^'"`$\n]+)['"`]/g,
    )) {
      if (/^(?:\.|\/)/.test(name)) {
        if (!nodeFile(resolve(here, name)) && !/\.\w+$/.test(name)) unseen.add(`${name} of ${path}`)
      } else if (!name.startsWith('node:') && !NODE.has(name.split('/')[0]!))
        unseen.add(`the package ${name}`)
    }
    for (const line of text.split('\n'))
      if (/\b(?:require|import)\b/.test(line))
        for (const run of runsOf(line)) if (run.includes('/')) nodeFile(resolve(here, run))
  }

  const readShell = (path: string, text: string) => {
    const places = [...above(path), folder]
    // `"$HERE/../lib/rules.sh"`: what comes before the first slash is only known when it runs.
    for (const [, start = '', rest = ''] of text.matchAll(
      /([^\s;|&<>()'"=]*?["')}]*)\/([\w@%+./-]+)/g,
    ))
      for (const place of places) {
        if (/^(?:~|\$HOME|\$\{HOME\})$/.test(start) && home) take(resolve(home, rest))
        if (start === '.' || start === '..' || /^\w/.test(start)) take(resolve(place, start, rest))
        else take(resolve(place, rest))
      }
    for (const [, name = ''] of text.matchAll(
      /(?:^|[;&|(]|\bthen|\bdo)[ \t]*(?:exec[ \t]+)?(?:\.|source|sh|bash|dash|zsh|node|python[\d.]*|ruby|perl)[ \t]+(?:-\w+[ \t]+)*["']?([\w@%+.-]+)/gm,
    ))
      for (const place of places) take(join(place, name))
  }

  /** What it opens by a name in its text, whatever the language. */
  const readNames = (path: string, text: string) => {
    for (const line of text.split('\n'))
      if (OPENS.test(line))
        for (const run of runsOf(line))
          if (/\.\w+$|\//.test(run))
            for (const base of [...above(path), folder]) take(resolve(base, run))
  }

  while (queue.length > 0) {
    const path = queue.shift()!
    if (done.has(path)) continue
    if (done.size >= most) {
      unseen.add('more files than Score follows')
      break
    }
    done.add(path)
    const kind = extname(path)
    if (
      /^\.(?:json|jsonl|toml|ya?ml|txt|md|csv|ini|cfg|db|sqlite|lock|log|node|pyc|so)$/.test(kind)
    )
      continue
    if (/(?:^|\/)\.env[^/]*$/.test(path)) continue
    let raw
    try {
      if (statSync(path).size > TEXT_MAX) {
        // Node or Python itself, wherever it stands.
        if (isProgram(path)) continue
        unseen.add(`what ${path} brings in`)
        continue
      }
      raw = readFileSync(path, 'utf8')
    } catch {
      unseen.add(`what ${path} brings in`)
      continue
    }
    if (raw.includes('\0')) continue
    const first = /^#!.*$/m.exec(raw.slice(0, 200))?.[0] ?? ''
    const node = /^\.[cm]?[jt]s$/.test(kind) || /\b(?:node|bun|deno|tsx)\b/.test(first)
    const text = withoutRemarks(raw, node)
    if (node) readNode(path, text)
    else if (/^\.pyw?$/.test(kind) || /python/.test(first)) readPython(path, text)
    else if (/^\.(?:ba|z|k)?sh$/.test(kind) || kind === '' || /sh\b/.test(first))
      readShell(path, text)
    else unseen.add(`what ${path} brings in`)
    readNames(path, text)
  }
  for (const script of scripts) files.delete(script)
  return { files: [...files], unseen: [...unseen] }
}
