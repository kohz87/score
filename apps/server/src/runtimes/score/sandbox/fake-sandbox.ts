import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isInside } from '../../../workspace/policy.ts'
import type { FolderWatch } from '../made-files/watch.ts'
import type { FileAnswer, FileRequest } from '../tools/file-request-types.ts'
import { answerWord } from '../tools/file-request.ts'
import { asksTooMuch, type SandboxEnd, type SandboxRequest } from '../tools/sandbox.ts'
import type { Clock } from '../types.ts'
import { createPieces } from './clean-pieces.ts'
import { ownerOf, UNAVAILABLE, type DockerSandbox } from './live-runs.ts'
import type { OwnerField } from './until-gone.ts'

// The sandbox of fake mode: a few files in memory for each workspace and answers for a few commands. It starts no process
// and reaches no network, so it needs neither Docker nor bwrap (RT-runtime.md 13 #23). What a file tool or the command `save`
// writes becomes a real file in the folder, and only under the temporary folder, where fake mode's agents have theirs.

const START: Readonly<Record<string, string>> = {
  'README.md': '# Example\n\nA made-up workspace.\n',
  'build/output.txt': 'Made by an earlier build.\n',
}
const NOTHING = Buffer.alloc(0)
const HITS = 100
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex')

type Files = Map<string, string>
const DEFAULT_MODE = 0o644

const isReal = (folder: string) =>
  existsSync(folder) && isInside(realpathSync(tmpdir()), realpathSync(folder))
/** The file as it lies in the folder counts, for a person can have changed it; one that never lay there is made up. */
function look(files: Files, saved: Set<string>, folder: string, path: string): number {
  const real = join(folder, path)
  if (isReal(folder) && existsSync(real) && statSync(real).isFile()) {
    files.set(path, readFileSync(real, 'utf8'))
    saved.add(path)
    return statSync(real).mode & 0o777
  }
  if (saved.delete(path)) files.delete(path)
  return DEFAULT_MODE
}
function keep(files: Files, saved: Set<string>, folder: string, path: string): void {
  if (!isReal(folder)) return
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), files.get(path)!)
  saved.add(path)
}

function answerFor(files: Files, request: FileRequest, mode: number): FileAnswer {
  if (request.op === 'search') {
    const inside = (path: string) =>
      request.path === '' || path === request.path || path.startsWith(`${request.path}/`)
    const hits = [...files].flatMap(([path, text]) =>
      inside(path)
        ? text
            .split('\n')
            .flatMap((line, n) =>
              line.includes(request.pattern) ? [{ path, line: n + 1, text: line }] : [],
            )
        : [],
    )
    return { ok: true, op: 'search', hits: hits.slice(0, HITS), more: hits.length > HITS }
  }
  const { path } = request
  const text = files.get(path)
  if (request.op === 'stat')
    return {
      ok: true,
      op: 'stat',
      file: text === undefined ? null : { bytes: Buffer.byteLength(text), hash: hashOf(text) },
    }
  if (request.op === 'write') {
    if ((text === undefined ? null : hashOf(text)) !== request.expect)
      return { ok: false, code: 'changed' }
    files.set(path, request.text)
    const bytes = Buffer.byteLength(request.text)
    return { ok: true, op: 'write', bytes, hash: hashOf(request.text) }
  }
  if (text === undefined) return { ok: false, code: 'not_found' }
  const lines = text.split(/(?<=\n)/)
  const kept = lines.slice(request.offset - 1, request.offset - 1 + request.limit)
  return {
    ok: true,
    op: 'read',
    firstLine: request.offset,
    lastLine: request.offset + kept.length - 1,
    bytes: Buffer.byteLength(text),
    hash: hashOf(text),
    mode,
    content: Buffer.from(kept.join('')),
  }
}

/** As the program of `file-script.ts` writes it. */
function written(answer: FileAnswer, word: string): Buffer {
  if (!answer.ok || answer.op !== 'read') return Buffer.from(`${word} ${JSON.stringify(answer)}\n`)
  const { content, ...head } = answer
  const line = `${word} ${JSON.stringify({ ...head, length: content.length })}\n`
  return Buffer.concat([Buffer.from(line), content])
}

/** What the example team runs in its project. */
const PROJECT: Readonly<Record<string, string>> = {
  'pnpm test': '3 checks passed',
  'pnpm lint': '3 checks passed',
  'git status': 'On branch main\nnothing to commit, working tree clean',
}

const top = (files: Files) => [...new Set([...files.keys()].map((path) => path.split('/')[0]!))]

function runCommand(files: Files, command: string): { code: number; text: string } {
  const [name, ...words] = command.trim().split(/\s+/)
  const target = words.at(-1) ?? ''
  const answer = PROJECT[command.trim()]
  if (answer !== undefined) return { code: 0, text: `${answer}\n` }
  if (command === 'ls') return { code: 0, text: `${top(files).sort().join('\n')}\n` }
  if (name === 'echo') return { code: 0, text: `${words.join(' ')}\n` }
  if (name === 'cat') {
    const text = files.get(target)
    return text === undefined
      ? { code: 1, text: `cat: ${target}: No such file or directory\n` }
      : { code: 0, text }
  }
  if (name === 'rm') {
    const gone = [...files.keys()].filter((path) => `${path}/`.startsWith(`${target}/`))
    for (const path of gone) files.delete(path)
    return { code: 0, text: `Removed ${gone.length} file(s) of ${target}.\n` }
  }
  return { code: 127, text: `sh: 1: ${name}: not found (this sandbox is made up)\n` }
}

const SAVED = /^[\w-]+(?:\.[\w-]+)+$/
/** `save coffee.html notes.md`: made-up files that a person can open. */
function save(folder: string, names: readonly string[]): { code: number; text: string } {
  if (!isReal(folder) || names.length === 0 || !names.every((name) => SAVED.test(name)))
    return { code: 1, text: 'save: not here (this sandbox is made up)\n' }
  for (const name of names) {
    const title = `A made-up ${name}`
    const page = `<!doctype html>\n<title>${title}</title>\n<h1>${title}</h1>\n<p>Saved by a command.</p>\n`
    writeFileSync(join(folder, name), name.endsWith('.html') ? page : `# ${title}\n`)
  }
  return { code: 0, text: `Saved ${names.length} file(s).\n` }
}

export function createFakeSandbox(clock: Clock, watch?: FolderWatch): DockerSandbox {
  const workspaces = new Map<string, Files>()
  /** Of each folder, what lies in it. */
  const onDisk = new Map<string, Set<string>>()
  const live = new Set<{ owner: string; stop: AbortController; over: Promise<unknown> }>()
  const filesOf = (folder: string): Files => {
    const files = workspaces.get(folder) ?? new Map(Object.entries(START))
    workspaces.set(folder, files)
    return files
  }
  const work = async (request: SandboxRequest, signal: AbortSignal): Promise<SandboxEnd> => {
    const { place, program, requestId, timeoutMs } = request
    const cut = { out: NOTHING, err: NOTHING, cut: true } as const
    if (signal.aborted) return { kind: 'stopped', ...cut }
    const { folder } = place
    const files = filesOf(folder)
    const saved = onDisk.get(folder) ?? new Set<string>()
    onDisk.set(folder, saved)
    const exited = (code: number, out: Buffer): SandboxEnd => {
      const end = { kind: 'exited', code, err: NOTHING, cut: false } as const
      if (!request.onPiece) return { ...end, out }
      const pieces = createPieces(request.onPiece)
      pieces.take('out', out)
      pieces.end(false)
      return { ...end, out: NOTHING }
    }
    for (const path of [...saved]) look(files, saved, folder, path)
    if (program.kind === 'files') {
      const asked = program.request
      const answer = answerFor(files, asked, look(files, saved, folder, asked.path))
      if (answer.ok && answer.op === 'write') keep(files, saved, folder, asked.path)
      return exited(0, written(answer, answerWord(requestId)))
    }
    if (program.kind === 'program') {
      const [file, ...args] = program.args
      const name = file.slice(file.lastIndexOf('/') + 1)
      if (name === 'cat' && args.length === 0) return exited(0, program.stdin)
      const { code, text } = runCommand(files, [name, ...args].join(' '))
      return exited(code, Buffer.from(text))
    }
    const sleep = /^sleep (\d{1,6})$/.exec(program.command.trim())
    if (sleep) {
      const ms = Number(sleep[1]) * 1000
      try {
        await clock.sleep(Math.min(ms, timeoutMs), signal)
      } catch {
        return { kind: 'stopped', ...cut }
      }
      return ms > timeoutMs ? { kind: 'timeout', ...cut } : exited(0, NOTHING)
    }
    const [name, ...names] = program.command.trim().split(/\s+/)
    const { code, text } =
      name === 'save' ? save(folder, names) : runCommand(files, program.command)
    for (const path of saved) if (!files.has(path)) rmSync(join(folder, path), { force: true })
    return exited(code, Buffer.from(text))
  }
  const stopAll = async (id: string, of: OwnerField) => {
    const running = [...live].filter((entry) => entry.owner === `${of}:${id}`)
    for (const entry of running) entry.stop.abort()
    await Promise.allSettled(running.map((entry) => entry.over))
    return 'stopped' as const
  }
  return {
    async run(request) {
      if (asksTooMuch(request)) return UNAVAILABLE
      const [id, of] = ownerOf(request.for)
      // As the real one: a person's command runs in Docker and without network, or not at all.
      if (of === 'codeCommandId' && (request.place.sandbox !== 'docker' || request.place.network))
        return UNAVAILABLE
      const stop = new AbortController()
      const start = () => work(request, AbortSignal.any([request.signal, stop.signal]))
      const working =
        watch && request.program.kind === 'shell' && of === 'runId'
          ? watch.around(request, start, () => false)
          : start()
      const entry = { owner: `${of}:${id}`, stop, over: working }
      live.add(entry)
      try {
        return await working
      } finally {
        live.delete(entry)
      }
    },
    stop: (runId) => stopAll(runId, 'runId'),
    stopCommand: (codeCommandId) => stopAll(codeCommandId, 'codeCommandId'),
    close: () => undefined,
  }
}
