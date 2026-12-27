import { namesOf, type VaultGit } from './git.ts'
import { blobName } from './memory/git-look.ts'

// What Knowledge's Git says of notes that are gone, for "Recently deleted" of the app (decision 238). It only looks.

export interface DeletedNote {
  path: string
  at: string
  /** The commit right before, which still has the file. */
  commit: string
}

const blobAt = async (git: VaultGit, commit: string, rel: string): Promise<string> =>
  (await git.look(['rev-parse', '--verify', '-q', `${commit}:${rel}`])).trim()

const nameFor = async (git: VaultGit, content: string | Buffer): Promise<string> =>
  blobName(content, (await git.look(['rev-parse', '--show-object-format'])).trim())

/** The last commit, when it has exactly these bytes at this place. Null: it hasn't, or nobody can say. */
export async function commitWith(
  git: VaultGit,
  rel: string,
  bytes: Buffer,
): Promise<string | null> {
  if (!git.available) return null
  try {
    const head = (await git.look(['rev-parse', '--verify', '-q', 'HEAD'])).trim()
    return (await blobAt(git, head, rel)) === (await nameFor(git, bytes)) ? head : null
  } catch {
    return null
  }
}

/** The file as a commit of the history of now has it, byte for byte. Null: there is none. */
export async function bytesAt(git: VaultGit, rel: string, commit: string): Promise<Buffer | null> {
  if (!git.available) return null
  try {
    await git.look(['merge-base', '--is-ancestor', commit, 'HEAD'])
    return await git.bytes(commit, rel)
  } catch {
    return null
  }
}

/** The words of the commits since then that put a file at this place, with Git's name for its bytes. Null: nobody can say. */
async function putSince(git: VaultGit, rel: string, since: string) {
  if (!git.available || (await git.ignoredUntracked([rel])).has(rel)) return null
  try {
    if (!(await git.hasCommits())) return []
    const out = await git.look([
      ...['log', '--raw', '--no-abbrev', '--no-renames', '-z'],
      ...['--format=%x1e%cI%x1f%s%x1f', '--', rel],
    ])
    // Git's times are whole seconds.
    const from = Math.floor(Date.parse(since) / 1000) * 1000
    return out.split('\x1e').flatMap((record) => {
      const [at, words, rest] = record.split('\x1f')
      const blob = /:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AMT]/.exec(rest ?? '')?.[1]
      return blob && Date.parse(at!) >= from ? [{ blob, words: words! }] : []
    })
  } catch {
    return null
  }
}

/** Whether a commit since then put these very bytes at this place, whatever stands there now. False too when nobody can say. */
export async function hadBytes(
  git: VaultGit,
  rel: string,
  bytes: string | Buffer,
  since: string,
): Promise<boolean> {
  const puts = (await putSince(git, rel, since)) ?? []
  if (puts.length === 0) return false
  const name = await nameFor(git, bytes)
  return puts.some(({ blob }) => blob === name)
}

/** Whether Score moved a note from there to here since then. */
export const hadMove = async (git: VaultGit, from: string, to: string, since: string) =>
  ((await putSince(git, to, since)) ?? []).some(({ words }) => words === `Move ${from} to ${to}`)

/** When Score deleted what stood here last, for a place where nothing stands now. Null: something else happened, or nobody can say. */
export async function deletedByScore(git: VaultGit, rel: string): Promise<string | null> {
  if (!git.available) return null
  try {
    const way = readWay(
      await git.look(['log', '-1', '--no-renames', '--name-status', '-z', WAY_FORMAT, '--', rel]),
      [rel],
    )
    return way.isDeleted && way.isTimed ? way.ended : null
  } catch {
    return null
  }
}

/** Where a text of this commit was since then. */
export interface TextsWay {
  /** The names of the note, the one it has now and the one it had then with them. */
  places: string[]
  /** When it stopped being the text of the note; null: it is the text of now. */
  ended: string | null
  /** False: a commit says that it was made later than now, so a clock was wrong and `ended` can't be trusted. */
  isTimed: boolean
  /** False: it went away from there by something else than a deletion in Score, so it may stand elsewhere, under another right. */
  isKnown: boolean
  /** The last thing that happened: Score deleted it. */
  isDeleted: boolean
  /** Since then it was only changed, or moved by Score, and at the very end perhaps deleted by Score: one note all the time. */
  isUnbroken: boolean
}

const WAY_FORMAT = '--format=%x1e%cI%x1f%aI%x1f%s%x1f'
function readWay(out: string, names: string[], now = Date.now()): TextsWay {
  const places = new Set(names)
  const way = { isTimed: true, isKnown: true, isDeleted: false, isUnbroken: true }
  let ended: string | null = null
  let isNewest = true
  for (const record of out.split('\x1e')) {
    const [committed, written, subject, rest] = record.split('\x1f')
    if (!committed || !written || rest === undefined) continue
    // A save that joined the one before keeps the time of the first; a clock may have been wrong.
    for (const at of [committed, written].map((one) => new Date(one))) {
      if (at.getTime() > now) way.isTimed = false
      if (ended === null || at.toISOString() < ended) ended = at.toISOString()
    }
    const [change = '', ...paths] = namesOf(rest)
    for (const name of paths) places.add(name)
    const byScore = change === 'D' && subject === `Delete ${paths[0]}`
    if (change === 'D' && !byScore) way.isKnown = false
    if (byScore && isNewest) way.isDeleted = true
    else if (change !== 'A' && change !== 'M' && !(/^R/.test(change) && subject === `Move ${paths[0]} to ${paths[1]}`)) way.isUnbroken = false // prettier-ignore
    isNewest = false
  }
  return { places: [...places], ended, ...way }
}

/** `then`: its name in that commit, when the note was renamed since. */
export async function wayOf(
  git: VaultGit,
  rel: string,
  commit: string,
  then: string | null = null,
): Promise<TextsWay> {
  const out = await git.look([
    ...['log', ...(then === null ? [] : ['--follow']), '--name-status', '-z'],
    ...[WAY_FORMAT, `${commit}..HEAD`, '--', rel],
  ])
  return readWay(out, [rel, then ?? rel])
}

/** Every Markdown file that went away since then and wasn't only moved, the newest first; each place once. */
export async function deletedSince(git: VaultGit, since: Date): Promise<DeletedNote[]> {
  if (!git.available || !(await git.hasCommits())) return []
  const out = await git.look([
    // Only the very same text elsewhere is a note that moved: one that is like it is another note.
    ...['log', `--since=${since.toISOString()}`, '-M100%', '--diff-filter=D', '--name-only', '-z'],
    '--format=%x1e%cI%x1f%P%x1f%s%x1f',
  ])
  const found = new Map<string, DeletedNote>()
  for (const record of out.split('\x1e')) {
    const [at, parents, subject, rest] = record.split('\x1f')
    const commit = parents?.split(' ')[0]
    if (!at || !commit || rest === undefined) continue
    for (const path of rest.replace(/^\0?\n?/, '').split('\0'))
      // A note that was moved into Memory is gone for Git alone.
      if (/\.md$/i.test(path) && !subject!.startsWith(`Move ${path} to `) && !found.has(path))
        found.set(path, { path, at: new Date(at).toISOString(), commit })
  }
  return [...found.values()]
}
