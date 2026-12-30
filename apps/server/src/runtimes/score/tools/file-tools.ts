import { join } from 'node:path/posix'
import { withKeyedLock } from '../../../keyed-lock.ts'
import type { FileAnswer, FileErrorCode, FileRequest } from './file-request-types.ts'
import {
  answerWord,
  decodeAnswer,
  FILE_TIMEOUT_MS,
  isBlockedPath,
  isGitPath,
  relativePath,
} from './file-request.ts'
import { take, type Allowed } from './allowed.ts'
import type { BeforeWrites, PlannedWrite } from './before-write.ts'
import type { Sandbox } from './sandbox.ts'
import type { SeenFiles } from './seen-files.ts'
import { cutText, toolText } from './tool-text.ts'
import type { CheckedCall, ToolResult, ToolRunner } from './types.ts'

// Read, search, write and edit for a Score agent. This server opens no file of a workspace: a command can put a link there
// that leads out of it. The program of `file-script.ts` does it, inside the sandbox.

type RedactKeys = (text: string) => string
type Told<Op extends FileRequest['op']> =
  | Extract<FileAnswer, { ok: true; op: Op }>
  | { ok: false; code: FileErrorCode | null; result: ToolResult }

export const FILE_WORDS: Record<FileErrorCode, string> = {
  not_found: 'There is no such file.',
  link: "This path goes through a link, which Score doesn't follow.",
  not_a_file: "This isn't an ordinary file.",
  binary: "This file isn't text.",
  too_big: 'This file is larger than 1 MB. Read a part of it with a command.',
  changed: 'This file changed since you read it. Read it again.',
  redacted:
    'This text holds [redacted] where the file has the real value. Leave that part as it is, with edit_file.',
  denied: 'The sandbox may not write here.',
  failed: "The file tool couldn't do this. The disk may be full.",
}
const OUTSIDE = 'Use a path inside the workspace.'
const HIDDEN = "Score doesn't open this file for an agent."
const GIT = "Score doesn't change files inside .git for an agent."
const FAILED = 'The file tool failed.'
const STOPPED = 'Stopped.'
const READ_FIRST =
  'Read this file first, all of it. If it is too long for one read, change it with edit_file.'
const BROKEN_TEXT = 'This text holds half a character. Write it again.'
const WHOLE_FILE = { offset: 1, limit: Number.MAX_SAFE_INTEGER }
const LINES_MAX = 2000
const MARK = '[redacted]'

const error = (text: string): ToolResult => ({ state: 'error', text })
const refused = (text: string, code: FileErrorCode | null = null) => ({
  ok: false as const,
  code,
  result: error(text),
})

/** One request in one new sandbox. */
export async function askSandbox<Op extends FileRequest['op']>(
  sandbox: Sandbox,
  allowed: Pick<Allowed, 'requestId' | 'runId' | 'agentId' | 'place'>,
  request: FileRequest & { op: Op },
  signal: AbortSignal,
): Promise<Told<Op>> {
  const { requestId, runId, agentId, place } = allowed
  const end = await sandbox.run({
    ...{ requestId, for: { runId, agentId }, place, signal },
    program: { kind: 'files', request },
    timeoutMs: FILE_TIMEOUT_MS,
  })
  // A write that didn't say how it ended may have been done.
  const state = request.op === 'write' ? 'unknown' : 'error'
  switch (end.kind) {
    case 'unavailable':
      return refused("The sandbox isn't available.")
    case 'timeout':
    case 'stopped': {
      const why = end.kind === 'timeout' ? 'The file tool took too long.' : STOPPED
      const text = state === 'unknown' ? `${why} The file may have been written.` : why
      return { ok: false, code: null, result: { state, text } }
    }
    case 'exited': {
      const answer = end.cut ? null : decodeAnswer(end.out, answerWord(requestId), request.op)
      if (answer === null) return { ok: false, code: null, result: { state, text: FAILED } }
      if (!answer.ok)
        return refused(
          answer.code === 'denied' && request.op !== 'write'
            ? 'The sandbox may not read this.'
            : FILE_WORDS[answer.code],
          answer.code,
        )
      return answer as Extract<FileAnswer, { ok: true; op: Op }>
    }
  }
}

/** File names are text of the workspace: one with a line break in it would look like another line of the answer. */
// eslint-disable-next-line no-control-regex
const shown = (path: string) => (/[\u0000-\u001f\u007f]/.test(path) ? JSON.stringify(path) : path)

const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Text without keys, and then the lines asked for: a part of a private key on its own has no shape. */
function readText(
  path: string,
  answer: { content: Buffer; bytes: number },
  call: { offset: number; limit: number },
  redactKeys: RedactKeys,
): { text: string; whole: boolean } {
  const original = answer.content.toString('utf8')
  const text = redactKeys(original)
  const lines = linesOf(text)
  const first = Math.max(1, call.offset)
  const part = lines.slice(first - 1, first - 1 + Math.min(Math.max(1, call.limit), LINES_MAX))
  const size = `${answer.bytes} bytes`
  const whole = part.length === lines.length
  if (part.length === 0) {
    const what = whole ? 'empty' : `no line ${first}, it has ${lines.length} lines`
    return { text: `${shown(path)}: ${what}, ${size}`, whole }
  }
  const where = `lines ${first} to ${first + part.length - 1} of ${lines.length}`
  const joined =
    lines.length === linesOf(original).length ? '' : ' (a key of several lines counts as one)'
  return { text: `${shown(path)}: ${where}${joined}, ${size}\n${part.join('')}`, whole }
}

function searchText(answer: Extract<FileAnswer, { op: 'search' }>): string {
  // The program skips these names too.
  const hits = answer.hits.filter((hit) => !isBlockedPath(hit.path))
  const lines = hits.map((hit) => `${shown(hit.path)}:${hit.line}: ${hit.text}`)
  if (hits.length === 0) lines.push('Nothing was found.')
  if (answer.more) lines.push('There may be more. Search for less, or in one folder.')
  return lines.join('\n')
}

/** How often and where a text occurs, overlapping ones too: each is a place that could have been meant. */
function occurrences(content: Buffer, part: Buffer): { count: number; first: number } {
  let count = 0
  const first = content.indexOf(part)
  for (let i = first; i >= 0; i = content.indexOf(part, i + 1)) count += 1
  return { count, first }
}
const marksIn = (text: string) => text.split(MARK).length - 1

type CallOf<Tool extends CheckedCall['tool']> = Extract<CheckedCall, { tool: Tool }>

export function createFileTools(deps: {
  sandbox: Sandbox
  redactKeys: RedactKeys
  seen: SeenFiles
  notes: BeforeWrites
}): ToolRunner {
  const { sandbox, redactKeys, seen, notes } = deps
  type Permission = Omit<Allowed, 'call'>
  const say = (text: string) => toolText(Buffer.from(text), redactKeys)

  async function read(
    by: Permission,
    call: CallOf<'read_file'>,
    path: string,
    signal: AbortSignal,
  ): Promise<ToolResult> {
    const request = { op: 'read' as const, path, ...WHOLE_FILE }
    const answer = await askSandbox(sandbox, by, request, signal)
    if (!answer.ok) {
      if (answer.code === 'not_found') seen.drop(by, path)
      return answer.result
    }
    const read = readText(path, answer, call, redactKeys)
    const told = cutText(Buffer.from(read.text), redactKeys)
    // Whoever saw a part of it doesn't know what a new text would erase.
    if (read.whole && told.whole) seen.set(by, path, answer.hash)
    return { state: 'ok', text: told.text }
  }

  async function search(by: Permission, pattern: string, path: string, signal: AbortSignal) {
    const answer = await askSandbox(sandbox, by, { op: 'search', pattern, path }, signal)
    if (!answer.ok) return answer.result
    return { state: 'ok' as const, text: say(searchText(answer)) }
  }

  /** Notes what is there, writes, and says how it ended. In doubt nobody says anything. */
  async function put(by: Permission, path: string, planned: PlannedWrite, signal: AbortSignal) {
    const { text, expect } = planned
    const noted = await notes.note(by, path, planned).catch(() => null)
    if (noted === null) return refused(FILE_WORDS.failed)
    const answer = await askSandbox(sandbox, by, { op: 'write', path, text, expect }, signal)
    if (answer.ok) await noted.done()
    else if (answer.result.state !== 'unknown') await noted.nothing()
    return answer
  }

  async function write(
    by: Permission,
    { text }: CallOf<'write_file'>,
    path: string,
    signal: AbortSignal,
  ): Promise<ToolResult> {
    if (!text.isWellFormed()) return error(BROKEN_TEXT)
    if (signal.aborted) return error(STOPPED)
    const expect = seen.get(by, path)
    let before: PlannedWrite['before'] = null
    if (expect !== null && notes.needsText(by, path)) {
      const file = await askSandbox(sandbox, by, { op: 'read', path, ...WHOLE_FILE }, signal)
      if (!file.ok) return file.code === 'not_found' ? error(FILE_WORDS.changed) : file.result
      if (file.hash !== expect) return error(FILE_WORDS.changed)
      before = file
    }
    const answer = await put(by, path, { text, expect, before }, signal)
    if (!answer.ok)
      return answer.code === 'changed' && expect === null ? error(READ_FIRST) : answer.result
    seen.set(by, path, answer.hash)
    return { state: 'ok', text: say(`${shown(path)}: written, ${answer.bytes} bytes`) }
  }

  async function edit(
    by: Permission,
    call: CallOf<'edit_file'>,
    path: string,
    signal: AbortSignal,
  ): Promise<ToolResult> {
    if (!call.old.isWellFormed() || !call.new.isWellFormed()) return error(BROKEN_TEXT)
    if (call.old === '') return error('Say which text to replace.')
    if (marksIn(call.new) > marksIn(call.old)) return error(FILE_WORDS.redacted)
    if (signal.aborted) return error(STOPPED)
    const file = await askSandbox(sandbox, by, { op: 'read', path, ...WHOLE_FILE }, signal)
    if (!file.ok) return file.result
    // Bytes that aren't UTF-8 would come back as something else.
    if (!Buffer.from(file.content.toString('utf8')).equals(file.content))
      return error(FILE_WORDS.binary)
    const old = Buffer.from(call.old)
    const { count, first } = occurrences(file.content, old)
    if (count === 0) return error("The text to replace wasn't found.")
    if (count > 1) return error(`The text to replace was found ${count} times.`)
    const before = file.content.subarray(0, first)
    const after = file.content.subarray(first + old.length)
    const text = Buffer.concat([before, Buffer.from(call.new), after]).toString('utf8')
    if (signal.aborted) return error(STOPPED)
    const answer = await put(by, path, { text, expect: file.hash, before: file }, signal)
    if (!answer.ok) return answer.result
    // An edit is not a reading: whoever hadn't read the whole file still hasn't.
    if (seen.get(by, path) === file.hash) seen.set(by, path, answer.hash)
    const from = linesOf(before.toString('utf8') + '.').length
    const to = from + Math.max(1, linesOf(call.new).length) - 1
    const where = `lines ${from} to ${to} changed`
    return { state: 'ok', text: say(`${shown(path)}: ${where}, ${answer.bytes} bytes`) }
  }

  return {
    async run(allowed, signal) {
      const call = take(allowed)
      switch (call.tool) {
        case 'shell':
        case 'web_fetch':
        case 'web_search':
        case 'mcp':
        case 'own':
        case 'browser':
        case 'desktop':
          return error("This isn't a file tool.")
        case 'read_file':
        case 'search_files':
        case 'write_file':
        case 'edit_file': {
          const path = relativePath(call.path)
          if (path === null) return error(OUTSIDE)
          if (isBlockedPath(path)) return error(HIDDEN)
          if (call.tool === 'read_file') return read(allowed, call, path, signal)
          if (call.tool === 'search_files') return search(allowed, call.pattern, path, signal)
          if (isGitPath(path)) return error(GIT)
          // Between the last look at a file and its rename another write of Score could slip in, whichever agent's it is.
          return withKeyedLock(`score-file:${join(allowed.place.folder, path)}`, () =>
            call.tool === 'write_file'
              ? write(allowed, call, path, signal)
              : edit(allowed, call, path, signal),
          )
        }
      }
    },
  }
}
