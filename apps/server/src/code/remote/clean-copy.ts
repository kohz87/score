import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from '../../errors.ts'
import { redactKeys } from '../../redact-keys.ts'
import { sha256 } from '../../runtimes/score/tools/digest.ts'
import { wordsOf } from '../git/git-parse.ts'
import { isId } from '../git/refs.ts'
import { isBundle } from './bundle-file.ts'
import { readNewCommits, type CommitFacts, type ReadGit } from './new-commits.ts'
import type { GitEnd, RemoteGit } from './remote-git.ts'

// The clean copy (RT.U4-5): a bare repository of Score's own for each folder, outside of it, which never sees the folder's
// settings, hooks or files. Commits come in as a file and are checked. Its settings are written anew by Score before each use.
// All it knows can be had again: when something is wrong with it, it is made anew. One use at a time (`push-pull.ts`).

/** `push`: Git may send a push elsewhere than it reads from (`pushInsteadOf`). */
export type Way = 'push' | 'pull'

export interface CleanCopy {
  /** Commits that needn't be handed over again. */
  known(): Promise<string[]>
  /** Of these ids those that are here, with all that comes before them. */
  here(ids: readonly string[]): Promise<string[]>
  /** Takes a bundle over, in which `branch` must be exactly `id`. */
  takeIn(file: string, branch: string, id: string): Promise<void>
  /** Where the person's own Git would go with this address, for their settings can rewrite it. */
  resolve(address: string, way: Way): Promise<string>
  /** From here on Git goes to exactly this address. False: the person's settings send it on all the same. */
  goesTo(address: string, way: Way): Promise<boolean>
  /** Whether a commit is known to be there: one that was pulled from this address, or pushed to it. */
  knows(address: string): Promise<boolean>
  /** What a push of `id` would bring to this address. `tooMany`: what to do when that is more than a card can show. */
  newCommits(id: string, address: string, tooMany: string): Promise<CommitFacts>
  /** The commit stands on this address now, with a person's yes. */
  noteThere(address: string, id: string): Promise<void>
  push(address: string, id: string, branch: string, signal: AbortSignal): Promise<GitEnd>
  /** `id` null: it failed, and `end` says how. */
  fetch(
    address: string,
    branch: string,
    signal: AbortSignal,
  ): Promise<{ end: GitEnd; id: string | null }>
  /** A file for the folder: all of `id` that `without` doesn't have. False: that is nothing. */
  bundle(id: string, without: readonly string[], file: string): Promise<boolean>
}

const REMOTE = 'score-address'
const REFS = 'refs/score'
const KEPT = `${REFS}/kept`
const IN = `${REFS}/in`
/** What `bundle` calls its commit. */
export const BUNDLE_REF = `${REFS}/out`
const thereOf = (address: string) => `${REFS}/at/${sha256(address).slice(0, 32)}`
/** More than this would only make the question longer. */
const KNOWN_MAX = 500
const MAX_BYTES = 1024 * 1024

/** Nothing of these is ever Score's: hooks, other object stores, a second file of settings, other places for the rest. */
const NEVER = [
  ...['hooks', 'info', 'config.worktree', 'commondir', 'worktrees', 'modules', 'shallow'],
  ...['objects/info/alternates', 'objects/info/http-alternates'],
]

/** Locks, and what was only half written: a pack that came can have 500 MB, and Git leaves it lying there when it is ended. */
const LEFT = /\.lock$|^\.?tmp[-_]|^config-|^gc\.pid$/

const conflict = (message: string) => new HttpError(409, 'conflict', message)
export const sayGit = ({ err }: Pick<GitEnd, 'err'>): string => {
  const words = redactKeys(wordsOf(err.toString('latin1'), 300))
  return words === '' ? '' : ` Git said: “${words}”`
}
const failed = (what: string, end: Pick<GitEnd, 'err' | 'why'>) =>
  new HttpError(
    502,
    'git_failed',
    end.why === 'late' ? `${what} It took too long.` : `${what}${sayGit(end)}`,
  )

/** In quotes, as Git's settings want it. */
const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`

/** `address`: the remote's. `exactly`: and no setting of the person's may rewrite it. */
function settingsText(format: string, address?: string, exactly = false): string {
  const lines = [
    '[core]',
    `\trepositoryformatversion = ${format === 'sha1' ? 0 : 1}`,
    '\tbare = true',
    '\tlogAllRefUpdates = false',
    ...(format === 'sha1' ? [] : ['[extensions]', `\tobjectFormat = ${format}`]),
    '[transfer]',
    '\tfsckObjects = true',
  ]
  if (address !== undefined) lines.push(`[remote ${quoted(REMOTE)}]`, `\turl = ${quoted(address)}`)
  if (address !== undefined && exactly) {
    // The longest rule that fits wins, and none is longer than the address itself.
    lines.push(`[url ${quoted(address)}]`)
    lines.push(`\tinsteadOf = ${quoted(address)}`, `\tpushInsteadOf = ${quoted(address)}`)
    if (/^https?:/.test(address))
      lines.push(`[http ${quoted(address)}]`, '\tfollowRedirects = false')
  }
  return `${lines.join('\n')}\n`
}

export const copyOf = (home: string, key: string) => path.join(home, 'code', `${key}.git`)

/** `like`: an id of the folder's, which says what kind of ids it has. */
export async function openCleanCopy({
  git,
  home,
  key,
  like,
}: {
  git: RemoteGit
  home: string
  key: string
  like: string | null
}): Promise<CleanCopy> {
  const copy = copyOf(home, key)

  async function kindOf(): Promise<string | null> {
    try {
      if (!(await lstat(copy)).isDirectory()) return null
      const text = await readFile(path.join(copy, 'config'), 'utf8')
      return /objectFormat = (\w+)/.exec(text)?.[1] ?? 'sha1'
    } catch {
      return null
    }
  }
  const there = await kindOf()
  const format = like === null ? (there ?? 'sha1') : like.length === 64 ? 'sha256' : 'sha1'

  async function make(): Promise<void> {
    await rm(copy, { recursive: true, force: true })
    await mkdir(copy, { recursive: true, mode: 0o700 })
    const end = await git.local(copy, [
      ...['init', '--quiet', '--bare', '--template=', `--object-format=${format}`, copy],
    ])
    if (end.code !== 0) throw failed('Score couldn’t make its own copy for Git.', end)
  }
  /** What an earlier use that was cut off left behind. Nobody else uses this copy, so nobody holds it. */
  async function clear(): Promise<void> {
    for (const name of await readdir(copy, { recursive: true }))
      if (LEFT.test(path.basename(name)))
        await rm(path.join(copy, name), { recursive: true, force: true })
  }
  const packs = path.join(copy, 'objects', 'pack')
  const packsNow = () => readdir(packs).catch((): string[] => [])
  /** Takes commits in, or leaves nothing of them on the disk. */
  async function orNothing<T>(work: () => Promise<T>, isIn: (done: T) => boolean): Promise<T> {
    const before = new Set(await packsNow())
    let done: { it: T } | undefined
    try {
      done = { it: await work() }
      return done.it
    } finally {
      if (!done || !isIn(done.it))
        for (const name of await packsNow())
          if (!before.has(name)) await rm(path.join(packs, name), { force: true })
    }
  }
  async function write(text: string): Promise<void> {
    for (const name of NEVER) await rm(path.join(copy, name), { recursive: true, force: true })
    const made = path.join(copy, `config-${randomUUID()}`)
    await writeFile(made, text, { flag: 'wx', mode: 0o600 })
    await rename(made, path.join(copy, 'config'))
  }

  const local = async (args: readonly string[], what: string, input?: string): Promise<string> => {
    const end = await git.local(copy, args, {
      max: MAX_BYTES,
      ...(input !== undefined && { input }),
    })
    if (end.code !== 0 || end.out.length >= MAX_BYTES) throw failed(what, end)
    return end.out.toString('latin1')
  }
  const lines = (text: string) => text.split('\n').filter(Boolean)
  const BROKEN = 'Score’s own copy for Git doesn’t work.'
  const NOT_TAKEN = 'Score didn’t take these commits over, so nothing was pushed.'

  /** So that Git keeps it. Older ones that it covers go. */
  async function hold(place: string, id: string): Promise<void> {
    const covered = await local(
      ['for-each-ref', `--merged=${id}`, '--format=%(refname)', place],
      BROKEN,
    )
    const own = `${place}/${id}`
    const changes = lines(covered).flatMap((ref) => (ref === own ? [] : [`delete ${ref}\n`]))
    await local(['update-ref', '--stdin'], BROKEN, `update ${own} ${id}\n${changes.join('')}`)
  }
  /** The commit a ref of `in` got, and the ref goes. */
  async function arrived(ref: string): Promise<string> {
    const id = (await local(['rev-parse', '--verify', `${ref}^{commit}`], BROKEN)).trim()
    if (!isId(id)) throw conflict(BROKEN)
    return id
  }
  const coming = () => `${IN}/${randomUUID()}`
  const FETCH = [
    ...['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-prune'],
    // Not in between: it would put old packs and new ones together.
    ...['--no-prune-tags', '--no-progress', '--no-auto-maintenance'],
  ]

  if (there !== format) await make()
  await chmod(copy, 0o700)
  await write(settingsText(format))
  await clear()
  try {
    const left = lines(await local(['for-each-ref', '--format=delete %(refname)', IN], BROKEN))
    if (left.length > 0) await local(['update-ref', '--stdin'], BROKEN, `${left.join('\n')}\n`)
  } catch {
    // It holds nothing that can't be had again.
    await make()
    await write(settingsText(format))
  }

  async function atRemote(way: Way): Promise<string> {
    const args = ['remote', 'get-url', ...(way === 'push' ? ['--push'] : []), REMOTE]
    const end = await git.network(copy, args, new AbortController().signal)
    if (end.code !== 0) throw failed('Git can’t say where this address leads.', end)
    return end.out.toString('utf8').replace(/\n$/, '')
  }

  return {
    async known() {
      const ids = lines(
        await local(
          [
            'for-each-ref',
            `--count=${KNOWN_MAX}`,
            '--sort=-committerdate',
            '--format=%(objectname)',
            KEPT,
            `${REFS}/at`,
          ],
          BROKEN,
        ),
      )
      return [...new Set(ids)]
    },
    async here(ids) {
      const wanted = [...new Set(ids)].filter(
        (id) => isId(id) && id.length === (format === 'sha1' ? 40 : 64),
      )
      if (wanted.length === 0) return []
      const said = lines(
        await local(
          ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
          BROKEN,
          `${wanted.join('\n')}\n`,
        ),
      )
      const commits = said.flatMap((line) =>
        line.endsWith(' commit') ? [line.split(' ')[0]!] : [],
      )
      if (commits.length === 0) return []
      // One that a cut-off use left lying about may lack what comes before it: only what the refs reach counts.
      const end = await git.local(
        copy,
        ['rev-list', ...commits, '--not', `--glob=${REFS}/*`, '--'],
        {
          max: MAX_BYTES,
        },
      )
      if (end.code !== 0 || end.out.length >= MAX_BYTES) return []
      const loose = new Set(lines(end.out.toString('latin1')))
      return commits.filter((id) => !loose.has(id))
    },
    async takeIn(file, branch, id) {
      if (!(await isBundle(file))) throw conflict(NOT_TAKEN)
      const ref = coming()
      await orNothing(
        async () => {
          const wanted = `refs/heads/${branch}:${ref}`
          const end = await git.local(copy, [...FETCH, '--quiet', '--', file, wanted])
          if (end.code !== 0) throw failed(NOT_TAKEN, end)
          const came = await arrived(ref)
          if (came === id) await hold(KEPT, id)
          await local(['update-ref', '-d', ref], BROKEN)
          if (came !== id)
            throw conflict(
              'Something here was changed since you looked, so nothing was done. Look again.',
            )
        },
        () => true,
      )
      // Whether it could tidy up or not: the commits are in.
      await git.local(copy, ['gc', '--auto', '--quiet'])
    },

    async resolve(address, way) {
      await write(settingsText(format, address))
      return atRemote(way)
    },
    async goesTo(address, way) {
      await write(settingsText(format, address, true))
      return (await atRemote(way)) === address
    },

    async knows(address) {
      const args = ['for-each-ref', '--count=1', '--format=%(refname)', thereOf(address)]
      return (await local(args, BROKEN)) !== ''
    },
    async newCommits(id, address, tooMany) {
      let end: GitEnd | undefined
      const read: ReadGit = async (args, options) => {
        end = await git.local(copy, args, options)
        return end.code === 0 && end.out.length < (options?.max ?? Infinity) ? end.out : null
      }
      const facts = await readNewCommits(read, id, ['--not', `--glob=${thereOf(address)}/*`])
      if (facts === 'too_many')
        throw conflict(
          `There are more than 1,000 commits that Score hasn’t seen at this address yet. ${tooMany}`,
        )
      if (facts === null)
        throw end?.code === 0 || end?.why === 'full' || /over limit \d+$/m.test(String(end?.err))
          ? conflict('These commits are too large to show here. Push them from your own terminal.')
          : failed(
              'Score couldn’t read these commits.',
              end ?? { err: Buffer.alloc(0), why: 'ended' },
            )
      return facts
    },
    noteThere: (address, id) => hold(thereOf(address), id),

    push: (address, id, branch, signal) =>
      git.network(
        copy,
        [
          // Nothing but this one branch, whatever the person's settings add to a push.
          ...['push', '--porcelain', '--no-follow-tags', '--no-signed', '--no-verify'],
          ...['--no-progress', '--', address, `${id}:refs/heads/${branch}`],
        ],
        signal,
      ),
    async fetch(address, branch, signal) {
      const ref = coming()
      return orNothing(
        async () => {
          const wanted = `refs/heads/${branch}:${ref}`
          const end = await git.network(copy, [...FETCH, '--', address, wanted], signal)
          if (end.code !== 0) return { end, id: null }
          const id = await arrived(ref)
          await hold(KEPT, id)
          await local(['update-ref', '-d', ref], BROKEN)
          return { end, id }
        },
        ({ id }) => id !== null,
      )
    },
    async bundle(id, without, file) {
      const rest = without.map((one) => `^${one}`)
      const newest = await local(['rev-list', '--max-count=1', id, ...rest, '--'], BROKEN)
      if (newest.trim() === '') return false
      await local(['update-ref', BUNDLE_REF, id], BROKEN)
      await local(
        ['bundle', 'create', '--quiet', file, BUNDLE_REF, ...rest],
        'Score couldn’t hand these commits over.',
      )
      await local(['update-ref', '-d', BUNDLE_REF], BROKEN)
      return true
    },
  }
}
