import { createHash } from 'node:crypto'
import type { VaultGit } from '../git.ts'

// Takes texts out of the vault's Git history for good (RT.U2-13): for notes that were an ordinary note, or a chat summary of an
// older Score, before they were memory. The commits stay with their dates and authors; only these files are missing in them.

/** `path` null: wherever these words stand, except in a note that is there now. */
export interface GitText {
  blob: string
  path: string | null
}

/** The name Git has for a content. */
export const blobOf = (text: string): string => {
  const bytes = Buffer.from(text)
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  a: '\x07',
  b: '\b',
  f: '\f',
  v: '\v',
}

/** A path of a fast-export line. The line holds bytes, one per character. */
function pathOf(written: string): string {
  const bytes = !written.startsWith('"')
    ? written
    : written
        .slice(1, -1)
        .replace(/\\([0-7]{3}|.)/g, (_, code: string) =>
          code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : (ESCAPES[code] ?? code),
        )
  return Buffer.from(bytes, 'latin1').toString('utf8')
}

/** The stream of `git fast-export --no-data` without the files `gone` names; null when none is in it. */
export function withoutFiles(
  stream: string,
  gone: (blob: string, path: string) => boolean,
): string | null {
  const out: string[] = []
  let found = false
  let at = 0
  while (at < stream.length) {
    const end = stream.indexOf('\n', at)
    const line = stream.slice(at, end === -1 ? undefined : end + 1)
    at += line.length
    const file = /^M \d+ ([0-9a-f]{40,64}) (.+)\n$/.exec(line)
    if (file && gone(file[1]!, pathOf(file[2]!))) {
      out.push(`D ${file[2]!}\n`)
      found = true
    } else out.push(line)
    // The words of a commit are counted, and may look like anything.
    const data = /^data (\d+)\n$/.exec(line)
    if (data) {
      out.push(stream.slice(at, at + Number(data[1])))
      at += Number(data[1])
    }
  }
  return found ? out.join('') : null
}

/** `isThere`: whether an ordinary note is at this path now. Throws when Git fails; it can be done again. */
export async function purgeFromGit(
  git: VaultGit,
  texts: readonly GitText[],
  isThere: (path: string) => boolean,
): Promise<void> {
  if (texts.length === 0) return
  const named = new Set(
    texts.flatMap(({ blob, path }) => (path === null ? [] : [`${blob} ${path}`])),
  )
  const blobs = new Set(texts.map(({ blob }) => blob))
  const stored = await git.raw(['cat-file', '--batch-check=%(objecttype)'], {
    input: [...blobs].join('\n') + '\n',
  })
  // Git has none of them, not even in a commit that was replaced.
  if (!/^blob$/m.test(stored)) return
  const refs = await git.raw(['for-each-ref', '--count=1'])
  if (refs !== '') {
    const stream = withoutFiles(
      await git.raw([
        'fast-export',
        '--all',
        '--no-data',
        '--reencode=no',
        '--signed-tags=strip',
        '--tag-of-filtered-object=rewrite',
      ]),
      (blob, path) => named.has(`${blob} ${path}`) || (blobs.has(blob) && !isThere(path)),
    )
    if (stream !== null) {
      await git.raw(['fast-import', '--force', '--quiet'], { input: stream })
      await git.raw(['reset', '-q'])
      git.forgetLast()
    }
  }
  await git.raw(['reflog', 'expire', '--expire=now', '--expire-unreachable=now', '--all'])
  await git.raw(['gc', '--quiet', '--prune=now'])
}
