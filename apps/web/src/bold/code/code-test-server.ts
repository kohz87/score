import { gitAnswer, TestAsks, type Discard } from './code-test-git.ts'
import type {
  CodeAuthor,
  CodeCommand,
  CodeReview,
  CodeComment,
  CodeFolder,
  CodeFolderAgents,
  CodeRunChanges,
  CodeRunDiff,
  CodePresence,
  GitState,
  WorkspaceEntry,
} from '@score/contract'

// Scripted folders of Code for unit and browser tests: the prototype's repository behind the routes of contract section 30.
// What a test wants to happen on them happens at the moment it says.

export interface Answer {
  status: number
  json?: unknown
  text?: string
  headers?: Record<string, string>
}
const FEED = 'apps/server/src/rooms/feed.ts'
export const FILES: Record<string, string> = {
  [FEED]:
    "import { db } from '../db'\n\n// Live activity feed for a room.\nexport async function loadFeed(roomId: string, since: number) {\n  const rows = await db.events.where({ roomId }).above(since)\n  return rows.sort((a, b) => a.at - b.at || a.seq - b.seq)\n}\n\nexport function sameMillisecond(a: { at: number }, b: { at: number }) {\n  return a.at === b.at\n}\n",
  'apps/server/src/rooms/feed.test.ts':
    "import { loadFeed } from './feed'\n\ntest('keeps events in the same millisecond', async () => {\n  const rows = await loadFeed('room-1', 0)\n  expect(rows).toHaveLength(3)\n})\n",
  'apps/web/src/room/Feed.tsx':
    'export function Feed({ rows }) {\n  return (\n    <ol className="feed">\n      {rows.map(r => <li key={r.id}>{r.text}</li>)}\n    </ol>\n  )\n}\n',
  'docs/upgrade-2.4.md':
    '# Upgrading to 2.4\n\n## Upgrading from 2.3\n1. Back up the data folder.\n2. Run score migrate.\n3. Restart.\n',
  'CHANGELOG.md':
    '# Changelog\n\n## 2.4\n- Faster room loading\n- Live screen on phones\n- Cost per model in Usage\n',
  'package.json': '{\n  "name": "score",\n  "version": "2.4.0",\n  "private": true\n}\n',
}
const NOW = Date.parse('2026-12-23T08:00:00.000Z')
export const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
export const id40 = (start: string) => start.padEnd(40, '0')

export const etagOf = (text: string): string => {
  let sum = 7
  for (const sign of text) sum = (sum * 31 + sign.codePointAt(0)!) >>> 0
  return `t${sum.toString(16)}-${text.length}`
}

export class TestFolder {
  readonly files: Map<string, string>
  /** Files that are no text, and how large they are. */
  readonly other = new Map<string, { size: number; reason: 'binary' | 'too_large' }>()
  readonly folders = new Set<string>()
  /** Files that can only be read, and why. */
  readonly fixed = new Map<string, 'link' | 'rights'>()
  /** Why the list of files and a search aren't whole. */
  cut: string | null = null
  presence: CodePresence['agents'] = []
  /** Who can be asked in this folder. */
  offered: CodeFolderAgents['agents'] = []
  comments: CodeComment[] = []
  commands: CodeCommand[] = []
  reviews: CodeReview[] = []
  /** What a diff of a file says; without one it is the prototype's. */
  readonly diffs = new Map<string, unknown>()
  readonly discarded = new Map<string, Discard>()
  git: GitState | null
  readonly about: CodeFolder

  constructor(about: Partial<CodeFolder> & Pick<CodeFolder, 'ref' | 'name'>, files = FILES) {
    this.about = {
      root: `/work/${about.name}`,
      ...{ git: { state: 'ok', reason: null }, box: { state: 'ready', reason: null } },
      ...{ writable: true, ...about },
    }
    this.files = new Map(Object.entries(files))
    this.git = {
      ...{ branch: 'release/2.4', branches: ['release/2.4', 'main', 'fix/feed-order'] },
      ...{ head: id40('4f2a91c'), ahead: 1, behind: 0, notShown: 0, hooks: false, programs: false },
      atRemote: true,
      remote: { name: 'origin', address: 'https://git.example/team/score.git' },
      changes: [
        {
          ...{ path: FEED, kind: 'changed', staged: false, unstaged: true },
          ...{ binary: false, submodule: false, entry: 'e1' },
        },
      ],
      log: [
        ['4f2a91c', 'Release notes 2.4', 20],
        ['9c1e2d3', 'Keep events in the same millisecond', 60 * 26],
        ['1b7e0aa', 'Room feed', 60 * 50],
      ].map(([id, subject, minutes]) => ({
        ...{ id: id40(id as string), subject: subject as string },
        ...{ author: 'builder', at: ago(minutes as number) },
      })),
    }
  }
  comment(over: Partial<CodeComment>): CodeComment {
    const comment: CodeComment = {
      id: `comment-${this.comments.length + 1}`,
      ...{ folder: this.about.ref, path: FEED, line: 5, place: 'here', answerTo: null },
      reviewId: null,
      lineText: '  const rows = await db.events.where({ roomId }).above(since)',
      by: { kind: 'agent', id: 'reviewer', name: 'reviewer' },
      text: 'Sort is stable here, good. Add a test with two equal timestamps?',
      ...{ at: ago(60), resolvedAt: null, sent: null, ...over },
    }
    this.comments.push(comment)
    return comment
  }
  command(over: Partial<CodeCommand> & Pick<CodeCommand, 'command'>): CodeCommand {
    const command: CodeCommand = {
      id: `command-${this.commands.length + 1}`,
      ...{ folder: this.about.ref, state: 'ended', code: 0, output: '', cut: false, note: null },
      ...{ askId: null, at: ago(5), endedAt: ago(4), ...over },
    }
    this.commands.push(command)
    return command
  }
  list(folder: string): WorkspaceEntry[] | null {
    const start = folder === '' ? '' : `${folder}/`
    const found = new Map<string, WorkspaceEntry>()
    const add = (path: string, last: WorkspaceEntry['kind'], size: number) => {
      if (!path.startsWith(start) || path === folder) return
      const [name, ...rest] = path.slice(start.length).split('/')
      const kind = rest.length > 0 ? 'dir' : last
      if (!found.has(name!))
        found.set(name!, { ...{ name: name!, kind, size, mtime: ago(9) }, hidden: name!.startsWith('.') }) // prettier-ignore
    }
    for (const [path, text] of this.files) add(path, 'file', text.length)
    for (const [path, { size }] of this.other) add(path, 'file', size)
    for (const path of this.folders) add(path, 'dir', 0)
    const there = folder === '' || this.folders.has(folder) || found.size > 0
    return there ? [...found.values()] : null
  }
}

export const refusal = (
  status: number,
  code: string,
  message: string,
  details?: unknown,
): Answer => ({
  status,
  json: { error: { code, message, ...(details === undefined ? {} : { details }) } },
})
export const NOT_THERE = refusal(404, 'not_found', 'That is no longer there.')

export class TestCode {
  /** Every request that changes something: `METHOD path`, and what it brought. */
  readonly calls: { what: string; body: Record<string, unknown> | null; key: string | null }[] = []
  private readonly answered = new Map<string, Answer>()
  /** Requests that fail while they are named here, as a part of their address. */
  readonly broken = new Set<string>()
  readonly asks = new TestAsks()
  /** What the run of a message changed, by the message. */
  readonly changes = new Map<string, CodeRunChanges>()
  /** The lines of one of its files, by path. */
  readonly diffs = new Map<string, CodeRunDiff>()
  author: CodeAuthor | null = { name: 'Ana Lee', email: 'ana@example.com' }

  constructor(readonly folders: TestFolder[]) {}

  answer(method: string, url: URL, sent: string | null, key: string | null): Answer {
    const body = sent ? (JSON.parse(sent) as Record<string, unknown>) : null
    const path = decodeURIComponent(url.pathname)
    if ([...this.broken].some((part) => path.includes(part)))
      return refusal(503, 'unavailable', 'Not now.')
    if (method !== 'GET' && method !== 'HEAD')
      this.calls.push({ what: `${method} ${path}`, body, key })
    const known = key === null ? undefined : this.answered.get(key)
    if (known) return known
    const answer = this.do(method, url, body)
    if (key !== null) this.answered.set(key, answer)
    return answer
  }

  private do(method: string, url: URL, body: Record<string, unknown> | null): Answer {
    const [, , , , ref, area, id] = url.pathname.split('/').map(decodeURIComponent)
    if (url.pathname === '/api/code/folders')
      return { status: 200, json: { folders: this.folders.map(({ about }) => about) } }
    if (url.pathname === '/api/code/author') {
      if (method === 'PUT') this.author = body as unknown as CodeAuthor
      return { status: 200, json: { author: this.author } }
    }
    if (url.pathname.startsWith('/api/code/asks'))
      return this.asks.answer(this, url.pathname.split('/')[4], body)
    if (url.pathname.startsWith('/api/code/messages/')) {
      const changes = this.changes.get(ref!)
      if (!changes) return NOT_THERE
      if (id !== 'file') return { status: 200, json: changes }
      const diff = this.diffs.get(url.searchParams.get('path')!)
      return diff ? { status: 200, json: diff } : NOT_THERE
    }
    const folder = this.folders.find(({ about }) => about.ref === ref)
    if (!folder) return NOT_THERE
    const root = url.searchParams.get('root')
    if (root !== null && root !== folder.about.root)
      return refusal(409, 'workspace_changed', 'This folder changed after it was shown. Reload it.')
    const path = url.searchParams.get('path') ?? ''
    if (area === 'tree') {
      const entries = folder.list(path)
      return entries ? { status: 200, json: { entries } } : NOT_THERE
    }
    if (area === 'files')
      return { status: 200, json: { files: [...folder.files.keys(), ...folder.other.keys()], cut: folder.cut } } // prettier-ignore
    if (area === 'search') return search(folder, url.searchParams)
    if (area === 'file') return method === 'PUT' ? write(folder, path, body!) : read(folder, path)
    if (area === 'entries' && method === 'POST') {
      const made = body as { path: string; kind: 'file' | 'dir' }
      if (folder.list(made.path) || folder.files.has(made.path))
        return refusal(409, 'exists', 'Something with that name is there already.')
      if (made.kind === 'dir') folder.folders.add(made.path)
      else folder.files.set(made.path, '')
      return { status: 201, json: {} }
    }
    if (area === 'entries') return remove(folder, path, url.searchParams.get('recursive') === '1')
    if (area === 'move') return move(folder, body as { from: string; to: string })
    if (area === 'git' || area === 'reviews') return gitAnswer(this, folder, method, url, body)
    if (area === 'agents') return { status: 200, json: { agents: folder.offered } }
    if (area === 'presence') return { status: 200, json: { agents: folder.presence } }
    if (area === 'comments') return comments(folder, method, path, id, body)
    if (area === 'commands') return commands(this, folder, method, url, id, body)
    return NOT_THERE
  }
}

function read(folder: TestFolder, path: string): Answer {
  const other = folder.other.get(path)
  if (other && /\.(png|pdf)$/.test(path)) {
    const headers = { etag: `"p${other.size}"`, 'content-type': 'image/png' }
    return { status: 200, text: '', headers: { ...headers, 'content-length': `${other.size}` } }
  }
  if (other) return { status: 200, json: { binary: true, ...other } }
  const text = folder.files.get(path)
  if (text === undefined) return NOT_THERE
  const fixed = folder.fixed.get(path)
  const headers = {
    ...{ etag: `"${etagOf(text)}"`, 'content-type': 'text/plain; charset=utf-8' },
    ...(fixed && { 'x-score-read-only': fixed }),
  }
  return { status: 200, text, headers }
}
/** The real one has tests of its own (`apps/server/test/code/search.property.test.ts`). */
function search(folder: TestFolder, asked: URLSearchParams): Answer {
  const words = asked.get('text') ?? ''
  const small = (text: string) => (asked.has('case') ? text : text.toLowerCase())
  const files = [...folder.files].flatMap(([path, text]) => {
    const hits = text.split('\n').flatMap((line, at) => {
      const from = small(line).indexOf(small(words))
      const end = from + words.length
      const around = { before: line.slice(0, from), match: line.slice(from, end), after: line.slice(end) } // prettier-ignore
      return from < 0 ? [] : [{ line: at + 1, column: from + 1, ...around }]
    })
    return hits.length > 0 ? [{ path, hits }] : []
  })
  return { status: 200, json: { files, cut: folder.cut } }
}
function write(folder: TestFolder, path: string, body: Record<string, unknown>): Answer {
  const now = folder.files.get(path)
  const etag = now === undefined ? null : etagOf(now)
  if (etag !== body.etag)
    return refusal(412, 'precondition_failed', 'The file changed on disk.', { etag })
  folder.files.set(path, body.content as string)
  return { status: 200, json: { etag: etagOf(body.content as string) } }
}
function remove(folder: TestFolder, path: string, all: boolean): Answer {
  if (folder.files.delete(path)) return { status: 200, json: {} }
  const inside = folder.list(path)
  if (!inside) return NOT_THERE
  if (inside.length > 0 && !all) return refusal(409, 'not_empty', 'This folder isn’t empty.')
  for (const one of folder.files.keys()) if (one.startsWith(`${path}/`)) folder.files.delete(one)
  folder.folders.delete(path)
  return { status: 200, json: {} }
}
function move(folder: TestFolder, { from, to }: { from: string; to: string }): Answer {
  if (folder.files.has(to) || folder.list(to))
    return refusal(409, 'exists', 'Something with that name is there already.')
  for (const [path, text] of [...folder.files])
    if (path === from || path.startsWith(`${from}/`)) {
      folder.files.delete(path)
      folder.files.set(to + path.slice(from.length), text)
    }
  if (folder.folders.delete(from)) folder.folders.add(to)
  return { status: 200, json: {} }
}
function comments(
  folder: TestFolder,
  method: string,
  path: string,
  id: string | undefined,
  body: Record<string, unknown> | null,
): Answer {
  if (method === 'GET')
    return {
      status: 200,
      json: { comments: folder.comments.filter((one) => path === '' || one.path === path) },
    }
  const sent = (agentId: unknown) =>
    typeof agentId === 'string' ? { agentId, roomId: `direct-${agentId}`, messageId: 'm1' } : null
  if (method === 'POST') {
    const { sendTo, ...words } = body as { sendTo: string | null; line: number; lineText: string }
    const file = folder.files.get((body as { path: string }).path)
    if (file?.split('\n')[words.line - 1] !== words.lineText)
      return refusal(409, 'conflict', 'This line isn’t what you saw any more. Look at the file again.') // prettier-ignore
    const by = { kind: 'person', id: 'you', name: 'You' } as const
    return { status: 201, json: folder.comment({ ...words, by, at: ago(0), sent: sent(sendTo) }) }
  }
  const comment = folder.comments.find((one) => one.id === id)
  if (!comment) return NOT_THERE
  if ('resolved' in body!) comment.resolvedAt = body.resolved ? ago(0) : null
  else comment.sent = sent(body!.sendTo)
  return { status: 200, json: comment }
}
function commands(
  { asks }: TestCode,
  folder: TestFolder,
  method: string,
  url: URL,
  id: string | undefined,
  body: Record<string, unknown> | null,
): Answer {
  if (method === 'GET' && !id) return { status: 200, json: { commands: folder.commands } }
  if (!id) {
    const open = { code: null, endedAt: null }
    const command = body!.line as string
    const risky = command.startsWith('rm ')
    const reasons = ['It deletes files.']
    const how = risky
      ? { state: 'asking', askId: asks.open(folder, 'command', { command, reasons }).id }
      : { state: 'running' }
    return {
      status: 201,
      json: folder.command({ command, ...open, ...how } as Parameters<TestFolder['command']>[0]),
    }
  }
  const command = folder.commands.find((one) => one.id === id)
  if (!command) return NOT_THERE
  if (method === 'POST') {
    Object.assign(command, { state: 'ended', note: 'You stopped it.', endedAt: ago(0) })
    return { status: 200, json: command }
  }
  const { id: same, folder: ref, state, code, output, cut, note, endedAt } = command
  const rest = { id: same, folder: ref, state, code, cut, note, endedAt }
  const after = Number(url.searchParams.get('after'))
  const from = after <= output.length ? after : 0
  return { status: 200, json: { ...rest, from, piece: output.slice(from) } }
}

/** The prototype's state: one file open to look at, a comment of the reviewer's, builder at work in it, one command done. */
export function sampleCode(): { code: TestCode; score: TestFolder } {
  const score = new TestFolder({ ref: 'project:score', name: 'score' })
  score.comment({})
  score.offered = [
    { agentId: 'builder', can: 'write' },
    { agentId: 'reviewer', can: 'read' },
  ]
  score.presence = [{ agentId: 'builder', path: FEED, line: 6, at: ago(0) }]
  score.command({
    command: 'pnpm test feed',
    output: ' ✓ apps/server/src/rooms/feed.test.ts (1 test) 12ms\n',
  })
  const builder = new TestFolder({ ref: 'agent:builder', name: 'builder' })
  builder.offered = [{ agentId: 'builder', can: 'write' }]
  const none = { state: 'none', reason: 'This folder has no Git repository.' } as const
  const reviewer = new TestFolder(
    { ref: 'agent:reviewer', name: 'reviewer', git: none },
    { 'notes.md': '# Notes\n' },
  )
  reviewer.git = null
  reviewer.offered = [{ agentId: 'reviewer', can: 'write' }]
  return { code: new TestCode([builder, reviewer, score]), score }
}
export const FEED_PATH = FEED
