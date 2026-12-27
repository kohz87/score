import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { KnowledgeAuthor, MemoryKept } from '@score/contract'
import { namesOf, type VaultGit } from '../git.ts'
import { authorFromGit } from '../note.ts'

// What memory asks of Knowledge's Git (RT.U2-13): it only looks. Score never changes that history.

/** How long the person waits for the answer whether Git has an older copy; after that it may have one. */
const LOOK_MS = 1500

export interface GitVersion {
  path: string
  at: string
  author: KnowledgeAuthor
  text: string
}

/** Every version Git has of the note that is at this path now, oldest first, also from under its earlier names. */
export async function textsOf(git: VaultGit, notePath: string): Promise<GitVersion[]> {
  if (!git.available) return []
  const out = await git.look([
    ...['log', '--follow', '-M90%', '--raw', '--no-abbrev', '-z'],
    ...['--format=%x1e%cI%x1f%an%x1f%ae%x1f', '--', notePath],
  ])
  const found: GitVersion[] = []
  for (const record of out.split('\x1e')) {
    const [at, name, email, rest] = record.split('\x1f')
    if (!at || rest === undefined) continue
    const raw = /:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]\d*\0([^]+)$/.exec(rest)
    const path = raw && namesOf(raw[2]!).at(-1)
    if (!path) continue
    // Deleted here once: what is older was another note.
    if (/^0+$/.test(raw[1]!)) break
    const text = await git.look(['cat-file', 'blob', raw[1]!])
    const author = authorFromGit(name ?? '', email ?? '')
    found.push({ path, at: new Date(at).toISOString(), author, text })
  }
  return found.reverse()
}

/** The name Git has for a content, in a repository of this object format. */
export const blobName = (text: string | Buffer, format: string): string =>
  createHash(format === 'sha256' ? 'sha256' : 'sha1')
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest('hex')

/**
 * Whether a commit of any branch or tag has a file at one of `paths`. `maybe`: Git has one of `texts` somewhere else, or it
 * can't be said, or not in time.
 */
export async function holdsOlder(
  git: VaultGit,
  paths: string[],
  texts: string[],
): Promise<MemoryKept['git']> {
  if (!git.available) return 'maybe'
  const quick = { timeout: LOOK_MS }
  try {
    // Fails where there is no repository any more: that is not the same as one without a commit.
    await git.look(['rev-parse', '--git-dir'], quick)
    if (!(await git.hasCommits())) return 'no'
    const refs = ['HEAD', '--branches', '--tags', '--remotes']
    const commit = await git.look(['log', ...refs, '-n', '1', '--format=%H', '--', ...paths], quick)
    if (commit !== '') return 'yes'
    const format = (await git.look(['rev-parse', '--show-object-format'], quick)).trim()
    const names = texts.filter((text) => text !== '').map((text) => blobName(text, format))
    if (names.length === 0) return 'no'
    const input = `${names.join('\n')}\n`
    const found = await git.look(['cat-file', '--batch-check=%(objecttype)'], { ...quick, input })
    return /^blob$/m.test(found) ? 'maybe' : 'no'
  } catch {
    return 'maybe'
  }
}

/** In any capitals: a file system may take them for the same folder. */
const ruleFor = (folder: string): string =>
  `/${folder
    .replace(/[\\*?[\]]/g, '\\$&')
    .replace(/[a-z]/gi, (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}]`)}/`

/**
 * Keeps these folders out of what anybody adds to Git by hand, without a file of the person's: a line for each in Git's own list.
 * What Git tracks there already stays tracked.
 */
export async function excludeFolders(git: VaultGit, root: string, folders: string[]) {
  if (!git.available || folders.length === 0) return
  const place = (await git.look(['rev-parse', '--git-path', 'info/exclude'])).trim()
  const file = resolve(root, place)
  const now = await readFile(file, 'utf8').catch(() => '')
  const known = new Set(now.split('\n'))
  const rules = folders.map(ruleFor).filter((rule) => !known.has(rule))
  if (rules.length === 0) return
  await mkdir(dirname(file), { recursive: true })
  const start = now === '' || now.endsWith('\n') ? now : `${now}\n`
  await writeFile(file, `${start}${rules.join('\n')}\n`)
}
