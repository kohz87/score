import type { TeamSkillFile } from '@score/contract'

// What a chosen folder would become as a skill (RT.R4-10): read here so that the person sees it before anything is sent.
// The server looks at everything again and has the last word (apps/server/src/domain/skills/parse.ts).

export const SKILL_FILE = 'SKILL.md'
const MOST_FILES = 64
const FILE_BYTES = 262_144
const ALL_BYTES = 1_048_576
const PATH_CHARS = 200
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

/** A file as the browser hands it over: `path` still begins with the folder's own name. */
export type PickedFile = { path: string; bytes: Uint8Array }
export type KeptFile = TeamSkillFile & { bytes: number }
export type SkillPreview = {
  name: string
  /** Null when it isn't written in the plain way; the server reads it all the same. */
  description: string | null
  files: KeptFile[]
  left: { path: string; why: string }[]
  /** Why it can't be saved at all, or null. */
  problem: string | null
}

/** The text, or null when the bytes are none. */
function textOf(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return /[\0\uFFFD]/.test(text) ? null : text
  } catch {
    return null
  }
}

/** `name: value` at the top of SKILL.md when it stands on one line, with or without quotes; else null. */
function fieldOf(text: string, field: 'name' | 'description'): string | null {
  const block = /^\uFEFF?---[ \t]*\r?\n([^]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1]
  const line = block?.split(/\r?\n/).find((item) => item.startsWith(`${field}:`))
  const value = line?.slice(field.length + 1).trim() ?? ''
  const quoted = /^(["'])([^"'\\]*)\1$/.exec(value)
  if (quoted) return quoted[2]!.trim() || null
  // Anything YAML reads in its own way (a block, a list, a reference, a comment) is left to the server.
  return value === '' || /^[>|[\]{}&*!%@`"'#,?-]|: |:$| #/.test(value) ? null : value
}

function whyLeft(path: string, bytes: Uint8Array): string | null {
  if (path.split('/').some((part) => part.startsWith('.'))) return 'hidden file'
  if (path.length > PATH_CHARS || /[\\\p{Cc}]/u.test(path)) return 'its name can’t be used'
  if (bytes.length > FILE_BYTES) return 'larger than 256 KB'
  return textOf(bytes) === null ? 'not text' : null
}

export function previewSkill(picked: readonly PickedFile[]): SkillPreview {
  const folder = picked[0]?.path.split('/')[0] ?? ''
  const files: KeptFile[] = []
  const left: SkillPreview['left'] = []
  for (const { path: whole, bytes } of picked) {
    const path = whole.slice(whole.indexOf('/') + 1)
    const why = whyLeft(path, bytes)
    if (why) left.push({ path, why })
    else files.push({ path, text: textOf(bytes)!, bytes: bytes.length })
  }
  files.sort((a, b) => Number(b.path === SKILL_FILE) - Number(a.path === SKILL_FILE) || a.path.localeCompare(b.path)) // prettier-ignore
  const main = files.find(({ path }) => path === SKILL_FILE)
  const name = (main && fieldOf(main.text, 'name')) ?? folder
  const total = files.reduce((sum, file) => sum + file.bytes, 0)
  const problem = !main
    ? 'A skill needs a file SKILL.md at the top of its folder.'
    : files.length > MOST_FILES
      ? `A skill has at most ${MOST_FILES} files; this folder has ${files.length}.`
      : total > ALL_BYTES
        ? 'This skill is larger than 1 MB.'
        : !NAME.test(name)
          ? `“${name}” can’t be the name of a skill: only small letters, digits and hyphens.`
          : null
  return {
    name,
    description: main ? fieldOf(main.text, 'description') : null,
    files,
    left,
    problem,
  }
}

/** Reads the files of a folder the person chose. One that is far too large is not read at all. */
export async function readPicked(list: Iterable<File>): Promise<PickedFile[]> {
  return Promise.all(
    [...list].map(async (file) => ({
      path: file.webkitRelativePath || `skill/${file.name}`,
      bytes: new Uint8Array(await file.slice(0, FILE_BYTES + 1).arrayBuffer()),
    })),
  )
}

export const sizeWords = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${Math.max(1, Math.round(bytes / 1024))} KB`
