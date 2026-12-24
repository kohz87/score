import { posix } from 'node:path'
import { codeProblem } from './code-words.ts'

// What a command means, read from its words. There is no shell: a word is a word, whatever is in it. `npx` and `uvx` fetch
// code when they run, so Score never runs them: it reads which package they name, fetches it once and starts that copy.

export type Meaning =
  | {
      kind: 'package'
      from: 'npm' | 'PyPI'
      name: string
      version: string
      /** Which of its commands; null: the one named like the package. */
      bin: string | null
      args: string[]
    }
  | { kind: 'runtime'; with: 'node' | 'python'; args: string[] }
  /** A file in the folder that was copied. */
  | { kind: 'copied'; path: string; args: string[] }
  | { kind: 'system'; path: string; args: string[] }
  | { kind: 'no'; why: string }

const no = (why: string): Meaning => ({ kind: 'no', why })

const SHELLS = /^(?:ba|da|z|fi|k|c|tc)?sh$/
/** They fetch code by themselves, and Score couldn't say which. */
const FETCHERS = /^(?:npm|pnpm|pnpx|yarn|bun|bunx|deno|uv|pip3?|pipx|docker|podman|corepack)$/
const NPM_NAME = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/
const NPM_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?$/
const PY_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?(?:\[[A-Za-z0-9._,-]+\])?$/
const PY_VERSION = /^\d+(?:\.\d+)*(?:(?:a|b|rc)\d+)?(?:\.post\d+)?(?:\.dev\d+)?$/
const BIN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const FIX_NPM =
  'Fix the version: name@1.2.3. Without one, other code could run tomorrow than you approved today.'
const FIX_PY =
  'Fix the version: name==1.2.3 or name@1.2.3. Without one, other code could run tomorrow than you approved today.'

function npm(args: readonly string[]): Meaning {
  let rest = [...args]
  let spec: string | undefined
  for (;;) {
    const word = rest[0]
    if (word === '-y' || word === '--yes') rest = rest.slice(1)
    else if (spec === undefined && (word === '-p' || word === '--package')) {
      spec = rest[1] ?? ''
      rest = rest.slice(2)
    } else if (spec === undefined && word?.startsWith('--package=')) {
      spec = word.slice('--package='.length)
      rest = rest.slice(1)
    } else break
  }
  if (rest[0] === '--') rest = rest.slice(1)
  if (rest[0]?.startsWith('-')) return no(`Score doesn’t know the option ${rest[0]} of npx.`)
  const named = spec !== undefined
  const word = spec ?? rest.shift()
  if (!word) return no('Name the package: npx name@1.2.3.')
  const at = word.lastIndexOf('@')
  const [name, version] = at > 0 ? [word.slice(0, at), word.slice(at + 1)] : [word, '']
  if (!NPM_NAME.test(name)) return no(`${word} isn’t the name of an npm package.`)
  if (!NPM_VERSION.test(version)) return no(FIX_NPM)
  const bin = named ? rest.shift() : null
  if (bin === undefined || (bin !== null && !BIN.test(bin)))
    return no('Name the command after the package.')
  return { kind: 'package', from: 'npm', name, version, bin, args: rest }
}

function python(args: readonly string[]): Meaning {
  let rest = [...args]
  let spec: string | undefined
  if (rest[0] === '--from') {
    spec = rest[1] ?? ''
    rest = rest.slice(2)
  } else if (rest[0]?.startsWith('--from=')) {
    spec = rest[0].slice('--from='.length)
    rest = rest.slice(1)
  }
  if (rest[0]?.startsWith('-')) return no(`Score doesn’t know the option ${rest[0]} of uvx.`)
  const named = spec !== undefined
  const word = spec ?? rest.shift()
  if (!word) return no('Name the package: uvx name==1.2.3.')
  const [, name = word, version = ''] = /^([^=@]+)(?:==|@)(.*)$/.exec(word) ?? []
  if (!PY_NAME.test(name)) return no(`${word} isn’t the name of a Python package.`)
  if (!PY_VERSION.test(version)) return no(FIX_PY)
  const bin = named ? rest.shift() : null
  if (bin === undefined || (bin !== null && !BIN.test(bin)))
    return no('Name the command after the package.')
  return { kind: 'package', from: 'PyPI', name, version, bin, args: rest }
}

/** `copied`: a folder with the program goes with it. */
export function meaningOf(command: string, args: readonly string[], copied: boolean): Meaning {
  const means = readWords(command, args, copied)
  if (means.kind === 'no') return means
  // A package is a program of its own, whatever it is called.
  const name = means.kind === 'package' ? '' : posix.basename(command)
  const why = codeProblem(name, means.args, copied)
  return why === null ? means : no(why)
}
function readWords(command: string, args: readonly string[], copied: boolean): Meaning {
  const name = posix.basename(command)
  if (/\s/.test(command) && !command.includes('/'))
    return no('Put only the program here, and each of its words on a line of its own.')
  if (SHELLS.test(name)) return no('Score starts a program with its words, never a shell.')
  if (FETCHERS.test(name))
    return no(
      `${name} fetches code that Score can’t fix to one version. Use npx or uvx with a version, or a folder with the program.`,
    )
  if (name === 'npx' || name === 'uvx') {
    if (copied) return no(`${name} fetches its program, so there is no folder to copy.`)
    return name === 'npx' ? npm(args) : python(args)
  }
  if (command === 'node') return { kind: 'runtime', with: 'node', args: [...args] }
  if (command === 'python3' || command === 'python')
    return { kind: 'runtime', with: 'python', args: [...args] }
  if (command.startsWith('/')) {
    if (posix.normalize(command) !== command || !command.startsWith('/usr/'))
      return no(
        'Only programs of the system, under /usr, run from where they are. For any other, choose the folder it is in: Score runs a copy.',
      )
    return { kind: 'system', path: command, args: [...args] }
  }
  if (command.startsWith('~') || command.split('/').includes('..'))
    return no('Name the program as it is called inside its folder.')
  if (command.includes('/') || copied) {
    if (!copied) return no('Choose the folder this program is in.')
    return { kind: 'copied', path: posix.normalize(command), args: [...args] }
  }
  return { kind: 'system', path: `/usr/bin/${command}`, args: [...args] }
}
