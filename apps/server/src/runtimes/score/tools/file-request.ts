import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { isBlockedName, isGitName, parseRelativePath } from '../../../workspace/policy.ts'
import type { FileAnswer, FileErrorCode, FileRequest } from './file-request-types.ts'

// What is said to the program inside the sandbox (`file-script.ts`) and how its answer is read. Pure: nothing here opens a
// file. The request is one line of JSON and then the raw text to write; the answer is a word only Score knows, one line of
// JSON, and then raw bytes.

/** The largest file a tool opens. With the line before it, a whole file still fits in the output a sandbox keeps. */
export const FILE_MAX_BYTES = 1_000_000
export const FILE_TIMEOUT_MS = 30_000
/** The workspace as the sandbox shows it. */
export const WORKSPACE = '/workspace'

/** A path inside the workspace as `a/b`, `''` for the workspace itself, or null when it leads elsewhere. */
export function relativePath(input: string): string | null {
  if (!input.isWellFormed()) return null
  const inside =
    input === WORKSPACE || input.startsWith(`${WORKSPACE}/`)
      ? input.slice(WORKSPACE.length).replace(/^\/+/, '')
      : input
  try {
    return parseRelativePath(inside).join('/')
  } catch {
    return null
  }
}

/** Whether a part of this path has a name Score's own workspace page hides too. */
export const isBlockedPath = (path: string): boolean => path.split('/').some(isBlockedName)
/** Whether this path leads into a `.git`: what is written there can run outside, by Score's own git or the person's. */
export const isGitPath = (path: string): boolean => path.split('/').some(isGitName)

const secret = randomBytes(32)
/**
 * The word an answer starts with. Whoever starts the program and whoever reads its answer both have the tool call's
 * `requestId`, and nobody outside this process can work the word out.
 */
export const answerWord = (requestId: string): string =>
  createHmac('sha256', secret).update(requestId).digest('hex')

/** The program's whole input. `root` is another folder in tests only. */
export function encodeRequest(request: FileRequest, word: string, root: string): Buffer {
  const text = request.op === 'write' ? Buffer.from(request.text) : Buffer.alloc(0)
  const head = {
    ...request,
    ...(request.op === 'write' ? { text: undefined } : {}),
    word,
    root,
    max: FILE_MAX_BYTES,
    length: text.length,
  }
  return Buffer.concat([Buffer.from(`${JSON.stringify(head)}\n`), text])
}

const CODES = {
  not_found: true,
  link: true,
  not_a_file: true,
  binary: true,
  too_big: true,
  changed: true,
  redacted: true,
  denied: true,
  failed: true,
} satisfies Record<FileErrorCode, true>
const count = z.number().int().nonnegative()
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const Head = z.union([
  z.object({
    ok: z.literal(true),
    op: z.literal('read'),
    firstLine: count,
    lastLine: count,
    bytes: count,
    hash,
    mode: z.number().int().min(0).max(0o777),
    length: count,
  }),
  z.object({
    ok: z.literal(true),
    op: z.literal('search'),
    hits: z.array(z.object({ path: z.string(), line: count, text: z.string() })),
    more: z.boolean(),
  }),
  z.object({ ok: z.literal(true), op: z.literal('write'), bytes: count, hash }),
  z.object({
    ok: z.literal(true),
    op: z.literal('stat'),
    file: z.object({ bytes: count, hash }).nullable(),
  }),
  z.object({ ok: z.literal(false), code: z.string() }),
])

/**
 * The answer in a program's output. Null: this is no answer, so nobody knows what happened.
 */
export function decodeAnswer(out: Buffer, word: string, op: FileRequest['op']): FileAnswer | null {
  const start = Buffer.from(`${word} `)
  const end = out.indexOf(0x0a)
  if (end < 0 || !out.subarray(0, start.length).equals(start)) return null
  let parsed
  try {
    parsed = Head.safeParse(JSON.parse(out.toString('utf8', start.length, end)))
  } catch {
    return null
  }
  if (!parsed.success) return null
  const head = parsed.data
  const content = out.subarray(end + 1)
  if (!head.ok) {
    if (content.length > 0) return null
    const known = Object.hasOwn(CODES, head.code)
    return { ok: false, code: known ? (head.code as FileErrorCode) : 'failed' }
  }
  if (head.op !== op) return null
  if (head.op !== 'read') return content.length === 0 ? head : null
  const { length, ...rest } = head
  return length === content.length ? { ...rest, content } : null
}
