import { constants as C, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { isInside } from '../workspace/policy.ts'
import type { BoxPlan } from './box-start.ts'
import { copyCode, dropOldCode, hashFile, hashFolder, newCodeName } from './code-folder.ts'
import type { ProgramKeeper } from './keeper.ts'
import { forgetPlace, preparePlace, programPlace } from './place.ts'
import { ProgramError, type Code, type ProgramRow, type StartsWith } from './types.ts'
import type { Meaning } from './words.ts'

// Where a program's code comes from: a copy of a person's folder, a package that is fetched once, or this computer. Fetching
// is a box of its own with the internet, in which nothing of the package runs: npm leaves out its scripts, and uv takes only
// packages that are built already.

export type Known = Exclude<Meaning, { kind: 'no' }>
type Package = Extract<Meaning, { kind: 'package' }>
type At = Pick<ProgramRow, 'id' | 'base'>

export interface ProgramMaker {
  /** Copies the source, or looks at this computer's program. Null: it has to be fetched. */
  code(at: At, meaning: Known, source: string | null): Promise<Code | null>
  fetch(at: At, meaning: Package): Promise<Code>
  /** Another hash than the approved one: the code as it is now, or null when it is the same. */
  other(row: ProgramRow, code: Code): Promise<Code | null>
  /** Code that isn't in use any more. */
  tidy(at: At, code: Code | null): Promise<void>
  /** Everything of it, its own folder too. */
  forget(at: At): Promise<void>
}

export const FETCH_MS = 5 * 60_000
const PYTHON = '/usr/bin/python3'
const Manifest = z.object({
  version: z.string(),
  bin: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
})
const NO_FETCH = 'The package couldn’t be fetched. What was said is below.'
const NOT_THERE = 'This package has no such command.'

const realOf = (path: string): string | null => {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}
/** Never looked for on PATH: whoever can change that could put another program in its place. */
const firstOf = (places: readonly string[]) => places.map(realOf).find((path) => path !== null)
const npmOf = (node: string) =>
  firstOf([
    join(dirname(node), '../lib/node_modules/npm/bin/npm-cli.js'),
    '/usr/share/nodejs/npm/bin/npm-cli.js',
  ])
const uvOf = () => firstOf(['/usr/bin/uv', '/usr/local/bin/uv', join(homedir(), '.local/bin/uv')])

export type Find = typeof FOUND
const FOUND = { npm: npmOf, uv: uvOf }

/** How a package is fetched into `into`: what runs, and what of this computer it needs to see. */
export function fetchPlan(
  { from, name, version }: Pick<Package, 'from' | 'name' | 'version'>,
  { node, own, into, find = FOUND }: { node: string; own: string; into: string; find?: Find },
): Pick<BoxPlan, 'starts' | 'args' | 'shown' | 'env'> {
  const cache = join(own, 'cache')
  if (from === 'npm') {
    const npm = find.npm(node)
    if (npm === undefined) throw new ProgramError('npm isn’t installed beside Score’s Node.')
    return {
      starts: { with: 'node', file: npm },
      args: [
        ...['install', '--prefix', into, '--cache', cache, '--ignore-scripts', '--omit=dev'],
        ...['--no-audit', '--no-fund', '--no-update-notifier', '--save-exact'],
        ...['--registry=https://registry.npmjs.org/', '--', `${name}@${version}`],
      ],
      shown: [dirname(dirname(npm))],
    }
  }
  const uv = find.uv()
  if (uv === undefined) throw new ProgramError('uv isn’t installed on this computer.')
  return {
    starts: { with: 'itself', file: uv },
    args: [
      ...['pip', 'install', '--no-config', '--python', PYTHON, '--target', into],
      ...['--only-binary', ':all:', '--link-mode', 'copy', '--cache-dir', cache, '--no-progress'],
      ...['--', `${name}==${version}`],
    ],
    shown: [dirname(uv)],
    env: { UV_PYTHON_DOWNLOADS: 'never' },
  }
}

/** The file of the package's command, inside the code folder. */
async function startOf(root: string, { from, name, version, bin }: Package): Promise<StartsWith> {
  const inside = async (path: string): Promise<string> => {
    const real = await fs.realpath(join(root, path)).catch(() => null)
    if (real === null || real === root || !isInside(root, real) || !(await fs.stat(real)).isFile())
      throw new ProgramError(NOT_THERE)
    return real.slice(root.length + 1)
  }
  if (from === 'PyPI') {
    const plain = bin ?? name.replace(/\[.*$/, '')
    return { with: 'python', file: await inside(join('bin', plain)) }
  }
  const folder = join('node_modules', name)
  const manifest = await inside(join(folder, 'package.json'))
  const file = await fs.open(join(root, manifest), C.O_RDONLY | C.O_NOFOLLOW)
  let read: ReturnType<typeof Manifest.safeParse>
  try {
    if ((await file.stat()).size > 1_000_000) throw new ProgramError(NOT_THERE)
    read = Manifest.safeParse(JSON.parse(await file.readFile('utf8')))
  } catch {
    throw new ProgramError(NOT_THERE)
  } finally {
    await file.close()
  }
  if (!read.success || read.data.version !== version)
    throw new ProgramError('Another version came than the one that was named.')
  const plain = name.replace(/^@[^/]*\//, '')
  const bins =
    typeof read.data.bin === 'string' ? { [plain]: read.data.bin } : (read.data.bin ?? {})
  const names = Object.keys(bins)
  const chosen = bin ?? (names.length === 1 ? names[0]! : plain)
  if (!Object.hasOwn(bins, chosen)) throw new ProgramError(NOT_THERE)
  return { with: 'node', file: await inside(join(folder, bins[chosen]!)) }
}

export function createProgramMaker(deps: {
  /** Node's own full real path. */
  node: string
  keeper: Pick<ProgramKeeper, 'alone'>
  /** Tests: where npm and uv are. */
  find?: Find
}): ProgramMaker {
  const { node, keeper, find } = deps
  const fileOf = ({ with: runtime, file }: StartsWith): string => {
    const path = file ?? { node, python: PYTHON, itself: '' }[runtime]
    const real = realOf(path)
    if (real === null) throw new ProgramError(`${path} isn’t on this computer.`)
    return real
  }
  return {
    async code(at, meaning, source) {
      if (meaning.kind === 'package') return null
      const starts: StartsWith =
        meaning.kind === 'runtime'
          ? { with: meaning.with, file: null }
          : { with: 'itself', file: meaning.path }
      if (source === null) {
        const real = fileOf(starts)
        if (meaning.kind === 'system' && !isInside('/usr', real))
          throw new ProgramError(
            'Only programs of the system, under /usr, run from where they are.',
          )
        const start = starts.file === null ? starts : { ...starts, file: real }
        return { folder: null, ...(await hashFile(real)), start }
      }
      const place = programPlace(at.base, at.id)
      preparePlace(at.base, place)
      const folder = await copyCode(source, place)
      const root = join(place.top, folder)
      if (meaning.kind === 'copied') {
        const stat = await fs.lstat(join(root, meaning.path)).catch(() => null)
        if (!stat?.isFile() || (stat.mode & 0o100) === 0) {
          await fs.rm(root, { recursive: true, force: true })
          throw new ProgramError(
            `${meaning.path} isn’t a file in this folder that can be started. For a script, start with node or python3.`,
          )
        }
      }
      return { folder, ...(await hashFolder(root)), start: starts }
    },

    async fetch(at, meaning) {
      const place = programPlace(at.base, at.id)
      preparePlace(at.base, place)
      await dropOldFetches(place.top)
      const own = join(place.top, newCodeName().replace('code', 'fetch'))
      const into = join(own, 'code')
      await fs.mkdir(into, { recursive: true, mode: 0o700 })
      try {
        // Else npm looks for a project in the folders above.
        if (meaning.from === 'npm') await fs.writeFile(join(into, 'package.json'), '{}')
        const { code } = await keeper.alone(
          {
            ...{ id: at.id, place, own, code: null, internet: true, folders: [], values: {} },
            ...fetchPlan(meaning, { node, own, into, find }),
          },
          FETCH_MS,
          new AbortController().signal,
        )
        if (code !== 0) throw new ProgramError(NO_FETCH)
        const start = await startOf(into, meaning)
        const facts = await hashFolder(into)
        const folder = newCodeName()
        await fs.rename(into, join(place.top, folder))
        return { folder, ...facts, start }
      } finally {
        await fs.rm(own, { recursive: true, force: true })
      }
    },

    async other(row, code) {
      const now =
        code.folder === null
          ? await hashFile(fileOf(code.start))
          : await hashFolder(join(programPlace(row.base, row.id).top, code.folder)).catch(() => {
              throw new ProgramError(
                'Its code isn’t there any more. Change the connector, or fetch it again.',
              )
            })
      return now.hash === code.hash ? null : { ...code, ...now }
    },

    tidy: (at, code) => dropOldCode(programPlace(at.base, at.id), code?.folder ?? null),
    forget: (at) => forgetPlace(programPlace(at.base, at.id)),
  }
}

/** Of a Score that was killed while it fetched. */
async function dropOldFetches(top: string): Promise<void> {
  for (const name of await fs.readdir(top))
    if (name.startsWith('fetch-')) await fs.rm(join(top, name), { recursive: true, force: true })
}
