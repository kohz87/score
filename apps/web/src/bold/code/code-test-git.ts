import {
  CodeAskSchema,
  type CodeAsk,
  type GitChange,
  type GitCommitRequest,
  type GitFilesRequest,
  type GitState,
} from '@score/contract'
import { ago, id40, NOT_THERE, refusal } from './code-test-server.ts'
import type { Answer, TestCode, TestFolder } from './code-test-server.ts'

// Git, reviews and asks of the scripted folders: the rules a page can run into (what was seen, one answer), without Git.

const CHANGED = 'Something here was changed since you looked, so nothing was done. Look again.'
const conflict = (message: string) => refusal(409, 'conflict', message)
export interface Discard {
  change: GitChange
  text: string | undefined
}

export const change = (path: string, over: Partial<GitChange> = {}): GitChange => ({
  ...{ path, kind: 'changed', staged: false, unstaged: true, binary: false, submodule: false },
  ...{ entry: `${path} 1`, ...over },
})
const SAMPLE_DIFF = (path: string) =>
  `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n@@ -3,5 +3,5 @@\n // Live activity feed for a room.\n export async function loadFeed(roomId: string, since: number) {\n   const rows = await db.events.where({ roomId }).above(since)\n-  return rows.sort((a, b) => a.at - b.at)\n+  return rows.sort((a, b) => a.at - b.at || a.seq - b.seq)\n }\n`

/** As the server compares: the commit, and the version of each file that was on the screen. */
const seen = (git: GitState, { head, files }: GitFilesRequest) =>
  git.head === head &&
  files.every(({ path, entry }) =>
    git.changes.some((one) => one.path === path && one.entry === entry),
  )

export function gitAnswer(
  code: TestCode,
  folder: TestFolder,
  method: string,
  url: URL,
  body: Record<string, unknown> | null,
): Answer {
  const { git, about } = folder
  const [area, act] = url.pathname.split('/').slice(5)
  if (area === 'reviews') {
    if (method === 'GET') return { status: 200, json: { reviews: folder.reviews } }
    const review = {
      ...(body as { branch: string; base: string; commitId: string; reviewer: string }),
      ...{ id: `review-${folder.reviews.length + 1}`, folder: about.ref, state: 'asked' as const },
      ...{ roomId: 'direct-reviewer', messageId: 'code-review:1', at: ago(0) },
    }
    folder.reviews.unshift(review)
    return { status: 201, json: review }
  }
  if (!git) return NOT_THERE
  if (act === undefined) return { status: 200, json: git }
  if (act === 'diff') {
    const path = url.searchParams.get('path')!
    const staged = url.searchParams.get('staged') === '1'
    const known = git.changes.find((one) => one.path === path)
    if (!known || (staged ? !known.staged : !known.unstaged))
      return refusal(404, 'not_found', 'There are no changes in this file any more.')
    const diff = folder.diffs.get(path) ?? { kind: 'text', diff: SAMPLE_DIFF(path) }
    return { status: 200, json: { path, staged, ...(diff as object) } }
  }
  if (act === 'discarded') {
    const until = new Date(Date.parse(ago(0)) + 7 * 86_400_000).toISOString()
    const discarded = [...folder.discarded].map(([id, { change: one }]) => ({ id, until, path: one.path, count: 1 })) // prettier-ignore
    return { status: 200, json: { discarded: discarded.reverse() } }
  }
  const files = body as unknown as GitFilesRequest
  if (act === 'undo') {
    const kept = folder.discarded.get((body as { id: string }).id)
    if (!kept) return refusal(404, 'not_found', 'Score doesn’t have these changes any more.')
    git.changes.push(kept.change)
    if (kept.text !== undefined) folder.files.set(kept.change.path, kept.text)
    folder.discarded.delete((body as { id: string }).id)
    return { status: 200, json: git }
  }
  if (act === 'switch') {
    const { branch, create, head } = body as { branch: string; create: boolean; head: string }
    if (head !== git.head) return conflict(CHANGED)
    if (create === git.branches.includes(branch))
      return conflict(create ? 'There is a branch with this name already.' : 'There is no branch with this name.') // prettier-ignore
    if (create) git.branches.push(branch)
    git.branch = branch
    return { status: 200, json: git }
  }
  if (act === 'push' || act === 'pull') {
    const { branch, head } = body as { branch: string; head: string }
    if (head !== git.head || branch !== git.branch) return conflict(CHANGED)
    const where = { address: git.remote!.address, addressIsNew: true, branch }
    const commits = git.log.slice(0, Math.max(1, git.ahead)).map(({ id, subject }) => ({ id, subject })) // prettier-ignore
    const facts = { commits, files: 2, keys: [], searchedAll: true, largeFiles: false }
    const ask = code.asks.open(folder, act, act === 'push' ? { ...where, ...facts } : where)
    return { status: 201, json: ask }
  }
  if (!seen(git, files)) return conflict(CHANGED)
  const named = git.changes.filter((one) => files.files.some(({ path }) => path === one.path))
  if (act === 'stage' || act === 'unstage') {
    for (const one of named)
      Object.assign(one, { staged: act === 'stage', unstaged: act !== 'stage', entry: `${one.entry}+` }) // prettier-ignore
    return { status: 200, json: git }
  }
  git.changes = git.changes.filter((one) => !named.includes(one))
  if (act === 'discard') {
    const id = `undo-${folder.discarded.size + 1}`
    const [one] = named as [GitChange]
    folder.discarded.set(id, { change: one, text: folder.files.get(one.path) })
    return {
      ...{ status: 200, json: { git, undo: { id, until: new Date(Date.parse(ago(0)) + 7 * 86_400_000).toISOString() } } }, // prettier-ignore
    }
  }
  const { message } = body as unknown as GitCommitRequest
  const id = id40(`c0${git.log.length}`)
  git.log.unshift({ id, subject: message.split('\n')[0]!, author: code.author!.name, at: ago(0) })
  Object.assign(git, { head: id, ahead: git.ahead + 1 })
  return { status: 201, json: { id, git } }
}

/** One answer for each, and only for the digest of its card. */
export class TestAsks {
  readonly all: CodeAsk[] = []

  open(folder: Pick<TestFolder, 'about'>, kind: CodeAsk['kind'], card: object): CodeAsk {
    const id = `ask-${this.all.length + 1}`
    const ask = CodeAskSchema.parse({
      ...{ id, kind, card, folder: folder.about.ref, state: 'open', result: null },
      digest: (this.all.length + 1).toString(16).padStart(64, 'a'),
      ...{ at: ago(1), expiresAt: ago(-9) },
    })
    this.all.push(ask)
    return ask
  }
  answer(code: TestCode, id: string | undefined, body: Record<string, unknown> | null): Answer {
    if (id === undefined) return { status: 200, json: { asks: this.all } }
    const ask = this.all.find((one) => one.id === id)
    if (!ask) return refusal(404, 'not_found', 'Couldn’t find that question.')
    if (ask.state !== 'open') return conflict('This was answered or closed already.')
    if (body?.digest !== ask.digest)
      return conflict('This isn’t what you were shown. Look at it again, then answer.')
    const allowed = body.choice === 'allow'
    ask.state = allowed ? 'used' : 'refused'
    const command = code.folders.flatMap(({ commands }) => commands).find((c) => c.askId === id)
    if (command && allowed) command.state = 'running'
    else if (command)
      Object.assign(command, { state: 'refused', note: 'You said no, so it didn’t run.', endedAt: ago(0) }) // prettier-ignore
    return { status: 200, json: ask }
  }
}
