import { createHash } from 'node:crypto'
import { redact } from '../redact.ts'
import { isTextType } from '../media/sniff.ts'
import { WorkspaceError } from '../workspace/policy.ts'

export const INLINE_FILE_BYTES = 64 * 1024
export const INLINE_MESSAGE_BYTES = 200 * 1024
/** So many files of one name are told apart by a number; browsers call every pasted picture `image.png`. */
const NUMBERED = 5
/** A name of a file may have 255 bytes; the rest is for what tells it from others. */
const NAME_BYTES = 180
const NAME_SIGNS = 100

export interface AttachedDocument {
  mediaId: string
  name: string
  contentType: string
  size: number
  /** One for an agent that opens it as a file (decision 271). */
  picture?: true
  /** Reads the stored bytes; called once, when that file is handled, so ten big files are never in memory together. */
  load(): Buffer
}
export interface WorkspaceReference {
  agentId: string
  path: string
}
/** The part of an agent's workspace that saving needs (the Workspace class satisfies it). */
export interface AttachmentWorkspace {
  create(path: string, kind: 'dir'): Promise<void>
  upload(path: string, bytes: Buffer): Promise<unknown>
  remove(path: string, recursive: false): Promise<void>
  isInRepository(): Promise<boolean>
  read(path: string, options: { download: true }): Promise<{ kind: string; bytes?: Buffer }>
}

/** A file name that is safe as one path component: no directories, control characters or leading dots. */
export function safeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  const cleaned = base
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\p{L}\p{N}._ ()+-]/gu, '_')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
  const ending = /(?<=.)\.[A-Za-z0-9]{1,10}$/.exec(cleaned)?.[0] ?? ''
  return cutName(cleaned.slice(0, cleaned.length - ending.length), ending)
}
const signs = new Intl.Segmenter('en', { granularity: 'grapheme' })
function cutName(stem: string, ending: string): string {
  // One sign can be longer than a whole name may be.
  let kept = ''
  for (const { segment } of signs.segment(stem.slice(0, 1000))) {
    const next = kept + segment + ending
    if (next.length > NAME_SIGNS || Buffer.byteLength(next) > NAME_BYTES) break
    kept += segment
  }
  return (kept || 'file') + ending
}

const PICTURE_ENDINGS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
}
/** The `n`th picture of a message: its ending says what it really is, for a program goes by that; a pasted one may have no name. */
export function pictureName(raw: string | undefined, contentType: string, n: number): string {
  const stem = raw?.trim() ? safeFileName(raw).replace(/\.(?:png|jpe?g|gif|webp|bmp|heic|tiff?|avif|svg)$/i, '') : '' // prettier-ignore
  return safeFileName(`${stem || `picture-${n}`}${PICTURE_ENDINGS[contentType] ?? '.png'}`)
}
const NAMED = { picture: 'Attached picture', document: 'Attached' } as const
const UNSAVED = ' (could not be saved to your workspace): '
const LOOK =
  'Open each of these files that is a picture and look at it before you answer, unless you see it already.'
const DONT_GUESS =
  'Don’t guess what a picture shows that you didn’t get; say that you don’t have it.'

const FENCE_LANGUAGE: Record<string, string> = {
  'text/markdown': 'markdown',
  'text/csv': 'csv',
  'application/json': 'json',
  'text/html': 'html',
}

export interface ToldFile {
  picture: boolean
  name: string
  /** As the agent is told it; null: it isn't given. */
  path: string | null
}
const lineOf = ({ picture, name, path }: ToldFile): string =>
  `${NAMED[picture ? 'picture' : 'document']}${path === null ? `${UNSAVED}${name}` : `: ${path}`}`
/** What to do with the pictures that were named. */
const picturesNote = (files: readonly ToldFile[]): string[] => {
  const pictures = files.filter(({ picture }) => picture)
  return [
    ...(pictures.some(({ path }) => path !== null) ? [LOOK] : []),
    ...(pictures.some(({ path }) => path === null) ? [DONT_GUESS] : []),
  ]
}
/** Of a message of the person, for the note about its files. */
export interface FileOfMessage extends ToldFile {
  messageId: string
  /** The message's words where a turn answers several; null: it is the only one. */
  words: string | null
}
const QUOTED = 80
/** One line of our own, whatever the words are. */
function sentWith(words: string | null): string {
  if (words === null) return '[Score] The person sent these files with the message you answer:'
  // As in what is told of the chat before (AP-13).
  const line = redact(words).replace(/\s+/g, ' ').trim()
  if (line === '') return '[Score] The person sent these files with a message without words:'
  let kept = ''
  for (const { segment } of signs.segment(line.slice(0, 1000))) {
    if (kept.length + segment.length > QUOTED) break
    kept += segment
  }
  return `[Score] The person sent these files with “${kept}${kept === line ? '' : '…'}”:`
}

/**
 * What a coding agent is told of the files of the messages it answers, made as its turn starts. It stands behind all that was
 * written before and is stored nowhere, so nobody's words are ever searched for it (AP-9).
 */
export function filesNote(files: readonly FileOfMessage[]): string {
  const blocks: string[] = []
  let last: string | undefined
  for (const file of files) {
    if (file.messageId !== last) blocks.push(sentWith(file.words))
    last = file.messageId
    blocks.push(lineOf(file))
  }
  return [...blocks, ...picturesNote(files)].join('\n\n')
}
/** Whether a stored text names this document already, by one of its copies or as not saved. Only decides whether it is named again. */
export const tellsOf = (input: string, name: string, copies: readonly string[]): boolean =>
  copies.some((path) => input.includes(path)) ||
  input.includes(lineOf({ picture: false, name, path: null }))
export const withFiles = (input: string, files: readonly FileOfMessage[]): string =>
  [input, filesNote(files)].filter(Boolean).join('\n\n')

function fenced(text: string, language: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${text}\n${fence}`
}

const kb = (size: number) => (size < 1024 ? `${size} B` : `${Math.round(size / 1024)} KB`)

// Cuts on a character boundary: a partial UTF-8 sequence at the end becomes nothing, never a replacement character.
function textOf(bytes: Buffer, limit: number): { text: string; truncated: boolean } {
  const truncated = bytes.length > limit
  const text = bytes.subarray(0, limit).toString('utf8').replace(/�+$/, '')
  return { text, truncated }
}

export interface AttachedNote {
  note: string
  notices: string[]
  saved: { mediaId: string; path: string }[]
  /** What couldn't be put there. */
  missed: { mediaId: string; name: string; why: string }[]
}

/**
 * The run-input text for one addressed agent (PLAN 5.30): text files inline (fenced, redacted, bounded), binary
 * documents saved under `attachments/<day>/` in that agent's workspace, workspace references named by path.
 * `workspace` is only called when a document has to be saved; if it throws, only the file names are sent.
 */
export async function attachmentNote(input: {
  agentId: string
  documents: readonly AttachedDocument[]
  references: readonly WorkspaceReference[]
  day: string
  workspace: () => Promise<AttachmentWorkspace>
  /** Of an agent that can work in another folder than its own, so that a path is told in full: `root` is where it works, `own` its own. */
  inFull?: { root: string; own: string | null } | null
  /** The files that are saved are told as the turn starts (`filesNote`), so not here. */
  toldLater?: boolean
}): Promise<AttachedNote> {
  const { inFull } = input
  const full = (root: string | null | undefined, path: string) => (root ? `${root}/${path}` : path)
  const blocks: string[] = []
  const notices: string[] = []
  const saved: AttachedNote['saved'] = []
  const missed: AttachedNote['missed'] = []
  let budget = INLINE_MESSAGE_BYTES
  let workspace: AttachmentWorkspace | null | undefined
  let unavailable = ''
  const used = new Set<string>()
  const told: ToldFile[] = []
  const tell = (file: ToldFile) => {
    told.push(file)
    blocks.push(lineOf(file))
  }
  for (const document of input.documents) {
    const { mediaId, name, picture } = document
    const isLater = input.toldLater === true && !isTextType(document.contentType)
    const lost = (why: string) => {
      if (!isLater) tell({ picture: picture === true, name, path: null })
      notices.push(`${name} was not saved for @${input.agentId}: ${why}`)
      missed.push({ mediaId, name, why: why.slice(0, 300) })
    }
    let bytes: Buffer
    try {
      bytes = document.load()
    } catch (error) {
      lost(error instanceof Error ? error.message : 'it could not be read')
      continue
    }
    const file = { ...document, bytes }
    if (isTextType(file.contentType)) {
      const head = `Attached file: ${file.name} (${file.contentType}, ${kb(file.size)})`
      if (budget <= 0) {
        blocks.push(
          `${head}\n(not included: the message already carries ${kb(INLINE_MESSAGE_BYTES)} of files)`,
        )
        continue
      }
      const limit = Math.min(INLINE_FILE_BYTES, budget)
      // Scrub before cutting, but only a window the size of the cut plus slack, not a 25 MB file.
      const window = textOf(file.bytes, limit + 4096)
      const shown = textOf(Buffer.from(redact(window.text)), limit)
      const text = shown.text
      const cut = window.truncated || shown.truncated
      budget -= Buffer.byteLength(text)
      blocks.push(
        `${head}\n${fenced(text, FENCE_LANGUAGE[file.contentType] ?? '')}${
          cut ? `\n(truncated: only the first ${kb(Buffer.byteLength(text))} are shown)` : ''
        }`,
      )
      continue
    }
    if (workspace === undefined) {
      try {
        workspace = await input.workspace()
      } catch (error) {
        workspace = null
        unavailable = error instanceof Error ? error.message : 'the workspace is unavailable'
      }
    }
    if (!workspace) {
      lost(unavailable)
      continue
    }
    try {
      const path = await saveDocument(workspace, input.day, file, used)
      saved.push({ mediaId: file.mediaId, path })
      if (!isLater) tell({ picture: picture === true, name, path: full(inFull?.root, path) })
    } catch (error) {
      lost(error instanceof Error ? error.message : 'it could not be written')
    }
  }
  blocks.push(...picturesNote(told))
  for (const ref of input.references)
    blocks.push(
      ref.agentId === input.agentId
        ? `Workspace file: ${full(inFull?.own, ref.path)}`
        : `Workspace file in @${ref.agentId}'s workspace: ${ref.path}`,
    )
  return { note: blocks.length ? `\n\n${blocks.join('\n\n')}` : '', notices, saved, missed }
}

const unlessThere = (error: unknown): false => {
  if (error instanceof WorkspaceError && error.code === 'exists') return false
  throw error
}
/**
 * In a repository the folder that Score makes hides itself from Git with all that is in it, so that no person's file gets into a
 * commit (docs/bugs/v2.md, NEW RF-9). One that is there already is somebody's, and stays as it is.
 */
async function makeDayFolder(workspace: AttachmentWorkspace, day: string): Promise<void> {
  const make = (dir: string) => workspace.create(dir, 'dir').then(() => true, unlessThere)
  await make('attachments')
  const folder = `attachments/${day}`
  if (!(await make(folder)) || !(await workspace.isInRepository())) return
  try {
    await workspace.upload(`${folder}/.gitignore`, Buffer.from('*\n')).catch(unlessThere)
  } catch (error) {
    // Without its list the next file would lie open there, so the next one begins anew.
    await workspace.remove(folder, false).catch(() => undefined)
    throw error
  }
}

async function saveDocument(
  workspace: AttachmentWorkspace,
  day: string,
  file: AttachedDocument & { bytes: Buffer },
  used: Set<string>,
): Promise<string> {
  await makeDayFolder(workspace, day)
  const name = safeFileName(file.name)
  const dot = name.lastIndexOf('.')
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  const hash = createHash('sha256').update(file.bytes).digest('hex').slice(0, 32)
  const marks = ['', ...Array.from({ length: NUMBERED - 1 }, (_, n) => `-${n + 2}`)]
  for (const mark of [...marks, `-${hash.slice(0, 8)}`, `-${hash}`]) {
    const path = `attachments/${day}/${stem}${mark}${extension}`
    if (used.has(path)) continue
    try {
      await workspace.upload(path, file.bytes)
      used.add(path)
      return path
    } catch (error) {
      if (!(error instanceof WorkspaceError && error.code === 'exists')) throw error
      // The same bytes already sit there (an edited message sent again): point at that file instead of copying.
      const existing = await workspace.read(path, { download: true }).catch(() => null)
      if (existing?.kind === 'download' && existing.bytes?.equals(file.bytes)) {
        used.add(path)
        return path
      }
    }
  }
  throw new Error('too many files with that name already exist')
}
