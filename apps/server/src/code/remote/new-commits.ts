import { setImmediate } from 'node:timers/promises'
import type { PushCard } from '@score/contract'
import { redactKeys } from '../../redact-keys.ts'
import { escapeUnseen } from '../../runtimes/score/tools/card.ts'
import { nameOf, wordsOf } from '../git/git-parse.ts'
import {
  isLargeFilePointer,
  isSecretPath,
  keysInFile,
  SEARCH_MAX_BYTES,
  SEARCH_ONE_MAX_BYTES,
} from './find-keys.ts'

// What the card of a push says about the commits (RT.U4-5), read from the clean copy and from nowhere else. Everything in them
// is an agent's text.

/** The card names every commit, so there can't be more. */
export const COMMITS_MAX = 1000
/** Then the search ends, and the card says that not all of it was searched. */
export const KEYS_MAX = 100
/** With `COMMITS_MAX` and `KEYS_MAX` the answer to an ask stays under what its receipt may hold. */
const SUBJECT_MAX = 80
const SHOWN_PATH_MAX = 200
const LIST_MAX_BYTES = 64 * 1024 * 1024
const BATCH_BYTES = 8 * 1024 * 1024

/** Git in the clean copy: what it printed, or null when it failed or printed more than `max`. */
export type ReadGit = (
  args: readonly string[],
  options?: { input?: string; max?: number; lists?: boolean },
) => Promise<Buffer | null>
export type CommitFacts = Pick<
  PushCard,
  'commits' | 'files' | 'keys' | 'searchedAll' | 'largeFiles'
>
type Found = PushCard['keys'][number]

interface NewFiles {
  paths: Set<string>
  /** Paths by the id of what is in them. */
  texts: Map<string, string[]>
}

const cut = (text: string, max: number): string => {
  const letters = [...text]
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text
}
/** One in which nothing can be seen is written out: a line that looks empty would hide a commit. */
function subjectOf(latin1: string): string {
  const text = redactKeys(wordsOf(latin1, 5000))
  const written = escapeUnseen(text)
  const isSeen = written.replace(/\\u\{[0-9a-f]+\}|\s/g, '') !== ''
  return cut(isSeen ? text : written, SUBJECT_MAX)
}
/** The end of a path says more than its beginning. */
function shownPath(latin1: string): string {
  const text = escapeUnseen(redactKeys(nameOf(latin1) ?? wordsOf(latin1, 4096)))
  const letters = [...text.replaceAll('\n', '\\u{a}').replaceAll('\t', '\\u{9}')]
  if (letters.length === 0) return '?'
  return letters.length > SHOWN_PATH_MAX
    ? `…${letters.slice(1 - SHOWN_PATH_MAX).join('')}`
    : letters.join('')
}

/**
 * The files of `diff-tree -c`. A merge is listed with what differs from all of its parents: whatever equals one of them is in
 * that parent, which is in this list itself or at the remote already.
 */
export function filesOf(raw: string): NewFiles | null {
  const files: NewFiles = { paths: new Set(), texts: new Map() }
  const parts = raw.split('\0')
  for (let n = 0; n + 1 < parts.length; n += 2) {
    const [, colons = '', rest = ''] = /^(:+)(.*)$/s.exec(parts[n]!) ?? []
    const words = rest.split(' ')
    const parents = colons.length
    if (parents === 0 || words.length !== 2 * parents + 3) return null
    const [mode, id, path] = [words[parents]!, words[2 * parents + 1]!, parts[n + 1]!]
    files.paths.add(path)
    // Removed, or a repository of its own.
    if (/^0+$/.test(id) || mode === '160000') continue
    const paths = files.texts.get(id) ?? []
    if (!paths.includes(path)) paths.push(path)
    files.texts.set(id, paths)
  }
  return files
}

/** What was asked for with `cat-file --batch`, one after the other. */
function* textsOf(out: Buffer): Generator<{ id: string; bytes: Buffer }> {
  for (let at = 0; at < out.length;) {
    const end = out.indexOf(10, at)
    const [id = '', , size = ''] = out.toString('latin1', at, end).split(' ')
    yield { id, bytes: out.subarray(end + 1, end + 1 + Number(size)) }
    at = end + 1 + Number(size) + 1
  }
}

/**
 * Where a key stands in a commit itself, as its bytes are and not as Git would show them: a commit names its own encoding, and
 * its names go to the remote like its message.
 */
function* keysInCommit(id: string, bytes: Buffer): Generator<Found> {
  const headers = bytes.toString('latin1').split('\n\n', 1)[0]!.split('\n').length
  const short = id.slice(0, 10)
  for (const line of keysInFile(bytes, KEYS_MAX))
    yield line !== null && line > headers + 1
      ? { path: `Message of commit ${short}`, line: line - headers - 1 }
      : { path: `Names in commit ${short}`, line: null }
}

/**
 * `known`: arguments for what the remote has already. Without new commits the newest one stands on the card: a new branch can
 * begin at an old commit. Null: there is too much of it for a card, or Git failed.
 */
export async function readNewCommits(
  git: ReadGit,
  id: string,
  known: readonly string[],
): Promise<CommitFacts | 'too_many' | null> {
  const list = await git(['rev-list', `--max-count=${COMMITS_MAX + 1}`, id, ...known, '--'], {
    max: 1024 * 1024,
  })
  if (list === null) return null
  const found = list.toString('latin1').split('\n').filter(Boolean)
  if (found.length > COMMITS_MAX) return 'too_many'
  const ids = found.length > 0 ? found : [id]
  // The card's first commit is the one that is pushed.
  if (ids[0] !== id) return null
  const input = `${ids.join('\n')}\n`

  const log = await git(
    [
      'log',
      '--no-walk=unsorted',
      '--stdin',
      '-z',
      '--no-show-signature',
      '--no-color',
      '--encoding=UTF-8',
      '--format=%H%x00%s',
    ],
    { input, max: LIST_MAX_BYTES, lists: true },
  )
  const raw = await git(
    [
      'diff-tree',
      '--stdin',
      '--root',
      '-r',
      '-c',
      '-z',
      '--no-renames',
      '--no-commit-id',
      '--no-ext-diff',
      '--no-textconv',
    ],
    { input, max: LIST_MAX_BYTES, lists: true },
  )
  const files = raw && filesOf(raw.toString('latin1'))
  if (log === null || !files) return null

  const keys: Found[] = []
  let searchedAll = true
  const isFull = () => keys.length >= KEYS_MAX

  const words = log.toString('latin1').split('\0')
  const commits: PushCard['commits'] = []
  for (const [n, wanted] of ids.entries()) {
    const [commit, subject = ''] = words.slice(n * 2, n * 2 + 2)
    if (commit !== wanted) return null
    commits.push({ id: commit, subject: subjectOf(subject) })
  }
  secrets: for (const paths of files.texts.values())
    for (const path of paths) {
      if (isFull()) break secrets
      if (isSecretPath(Buffer.from(path, 'latin1').toString('utf8')))
        keys.push({ path: shownPath(path), line: null })
    }

  const sizes = await git(['cat-file', '--batch-check=%(objectname) %(objectsize)'], {
    ...{ input: [...ids, ...files.texts.keys(), ''].join('\n'), max: LIST_MAX_BYTES },
  })
  if (sizes === null) return null
  // The small ones first, so that one large file doesn't keep a hundred others from being searched.
  const bySize = sizes
    .toString('latin1')
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ id: line.split(' ')[0]!, size: Number(line.split(' ')[1]) }))
    .sort((a, b) => a.size - b.size)
  let largeFiles = false
  let searched = 0
  for (let n = 0; n < bySize.length && !isFull();) {
    const batch: string[] = []
    let size = 0
    for (; n < bySize.length && (batch.length === 0 || size < BATCH_BYTES); n += 1) {
      const next = bySize[n]!
      if (!(next.size <= SEARCH_ONE_MAX_BYTES && searched + next.size <= SEARCH_MAX_BYTES)) {
        searchedAll = false
        n = bySize.length
        break
      }
      batch.push(next.id)
      size += next.size
      searched += next.size
    }
    if (batch.length === 0) break
    const out = await git(['cat-file', '--batch'], {
      ...{ input: `${batch.join('\n')}\n`, max: 4 * BATCH_BYTES + batch.length * 200 },
    })
    if (out === null) return null
    for (const { id: text, bytes } of textsOf(out)) {
      const paths = files.texts.get(text)
      if (paths === undefined) {
        keys.push(...keysInCommit(text, bytes))
        continue
      }
      largeFiles ||= isLargeFilePointer(bytes)
      if (isFull()) continue
      const lines = keysInFile(bytes, KEYS_MAX)
      if (lines.length === 0) continue
      // One text can stand at a hundred thousand paths.
      for (const path of paths) {
        if (isFull()) break
        const shown = shownPath(path)
        keys.push(...lines.map((line) => ({ path: shown, line })))
      }
    }
    // Others get their turn between two batches.
    await setImmediate()
  }
  if (isFull()) searchedAll = false
  const first = keys.slice(0, KEYS_MAX)
  return { commits, files: files.paths.size, keys: first, searchedAll, largeFiles }
}
