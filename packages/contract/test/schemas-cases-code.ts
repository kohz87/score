import type * as Contract from '../src/index.ts'
import * as contract from '../src/index.ts'
import { at, later } from './fixtures-common.ts'

const folder = 'agent:builder'
const commit = '4f2a91c0'.repeat(5)
const digest = 'ab'.repeat(32)
const ready = {
  ref: folder,
  name: 'Builder',
  root: '/home/person/builder',
  git: { state: 'ok', reason: null },
  box: { state: 'off', reason: 'Docker isn’t running.' },
  writable: true,
} satisfies Contract.CodeFolder
const change = {
  ...{ path: 'src/feed.ts', from: 'src/rooms.ts', kind: 'renamed' },
  ...{ staged: true, unstaged: false, binary: false, submodule: false, entry: 'e1' },
} satisfies Contract.GitChange
const logged = { id: commit, subject: '', author: 'builder', at } satisfies Contract.GitLogEntry
const remote = { name: 'origin', address: 'https://git.example/team/app' }
const git = {
  ...{ branch: 'main', branches: ['main'], head: commit, ahead: 1, behind: 0, remote },
  atRemote: true,
  ...{ changes: [change], notShown: 0, hooks: false, programs: false, log: [logged] },
} satisfies Contract.GitState
const hit = { line: 1, column: 5, before: 'let ', match: 'a', after: ' = 1' }
const seen = { head: commit, files: [{ path: 'src/feed.ts', entry: 'e1' }] }
const author = { name: 'Example Person', email: 'person@example.com' }
const command = {
  ...{ id: 'c1', folder, command: 'pnpm test', state: 'ended', code: 0, output: 'ok\n' },
  ...{ cut: false, note: null, askId: null, at, endedAt: later },
} satisfies Contract.CodeCommand

const pull = { address: remote.address, addressIsNew: true, branch: 'main' }
const push = {
  ...{ ...pull, commits: [{ id: commit, subject: 'Order the feed' }], files: 2 },
  ...{ keys: [{ path: 'a.env', line: 3 }], searchedAll: true, largeFiles: false },
  ...{ unseen: true, pullFirst: true, ownPrograms: false },
}
const risky = { command: 'rm -rf build', reasons: ['It deletes a folder.'] }
const base = {
  id: 'a1',
  folder,
  digest,
  state: 'open',
  at,
  expiresAt: later,
  result: null,
} as const
export const asks = [
  { ...base, kind: 'push', card: push },
  { ...base, kind: 'pull', card: pull },
  { ...base, kind: 'command', card: risky },
] satisfies Contract.CodeAsk[]

const comment = {
  ...{ id: 'n1', folder, path: 'src/feed.ts', line: 5, lineText: 'sort()', place: 'moved' },
  ...{ by: { kind: 'person', id: 'you', name: 'You' }, text: 'Newest first?', at },
  ...{ answerTo: null, reviewId: null, resolvedAt: null },
  sent: { agentId: 'builder', roomId: 'room-1', messageId: 'message-1' },
} satisfies Contract.CodeComment
const reviewed = { branch: 'feed', base: 'main', commitId: commit, reviewer: 'reviewer' }
const review = {
  ...{ ...reviewed, id: 'r1', folder, state: 'asked', roomId: null, messageId: null, at },
} satisfies Contract.CodeReview

const runChanges = {
  ...{ folder, count: 1, state: 'stands', reason: null, commands: true },
  files: [
    { path: 'src/feed.ts', inside: true, lines: ['-a', '+b'], more: false, added: 1, removed: 1 },
  ],
} satisfies Contract.CodeRunChanges

const lines = { from: 4, to: 5, text: 'a\nb' }
const about = { folder, root: '/work/score', path: 'src/feed.ts', lines }

/** Every request, each with a value that is taken. */
export const requests = [
  ['GitFilesRequestSchema', seen],
  ['GitUndoRequestSchema', { id: 'u1' }],
  ['GitCommitRequestSchema', { ...seen, message: 'Order the feed' }],
  ['GitSwitchRequestSchema', { head: null, branch: 'feed', create: true }],
  ['GitRemoteRequestSchema', { head: commit, branch: 'main' }],
  ['CodeAuthorSchema', author],
  ['CodeCommandRequestSchema', { line: 'pnpm test' }],
  ['CodeRunChangesRequestSchema', { to: 'undone' }],
  ['CodeAskAnswerSchema', { choice: 'allow', digest }],
  [
    'CodeCommentRequestSchema',
    { path: 'src/feed.ts', line: 5, lineText: '', text: 'Newest first?', sendTo: null },
  ],
  ['CodeCommentPatchSchema', { resolved: true }],
  ['CodeReviewRequestSchema', reviewed],
  ['CodeAboutRequestSchema', about],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, object]>

const rest = {
  ...{ id: 'c1', folder, state: 'running', code: null, from: 3, piece: 'ok\n', cut: false },
  ...{ note: null, endedAt: null },
} satisfies Contract.CodeCommandRest
export const codeThingChanged = { id: 'c1', folder } satisfies Contract.CodeThingChanged

export const codeCases = [
  ['FolderRefSchema', 'project:p 1', 'room:1'],
  ['CodeFolderSchema', ready, { ...ready, box: { state: 'off', reason: null } }],
  [
    'CodeFolderListSchema',
    { folders: [{ ...ready, root: null }] },
    { folders: [{ ...ready, root: '' }] },
  ],
  ['GitCommitIdSchema', commit, commit.toUpperCase()],
  ['GitBranchNameSchema', 'feature/feed', '--force'],
  ['GitChangeSchema', change, { ...change, kind: 'new' }],
  ['GitLogEntrySchema', logged, { ...logged, id: 'HEAD' }],
  ['GitRemoteSchema', remote, { name: 'origin' }],
  ['GitStateSchema', git, { ...git, ahead: -1 }],
  ['GitDiffSchema', { kind: 'binary', path: 'a.png', staged: false }, { kind: 'text', path: 'a' }],
  ['GitFilesRequestSchema', seen, { ...seen, files: [] }],
  ['GitDiscardedSchema', { git, undo: { id: 'u1', until: later } }, { git, undo: null }],
  [
    'GitDiscardedListSchema',
    { discarded: [{ id: 'u1', until: later, path: 'a.ts', count: 1 }] },
    { discarded: [{ id: 'u1', until: later, path: 'a.ts', count: 0 }] },
  ],
  ['GitUndoRequestSchema', { id: 'u1' }, {}],
  ['GitCommitRequestSchema', { ...seen, message: 'x' }, { ...seen, message: ' \n' }],
  ['GitCommittedSchema', { id: commit, git }, { id: commit }],
  [
    'GitSwitchRequestSchema',
    { head: commit, branch: 'feed', create: false },
    { head: commit, branch: 'feed' },
  ],
  ['GitRemoteRequestSchema', { head: commit, branch: 'main' }, { branch: 'main' }],
  ['CodeAuthorSchema', author, { ...author, email: 'nobody' }],
  ['CodeAuthorAnswerSchema', { author: null }, {}],
  ['CodeCommandRequestSchema', { line: 'ls' }, { line: 'ls\nrm -rf .' }],
  ['CodeCommandStateSchema', 'lost', 'open'],
  ['CodeCommandSchema', command, { ...command, note: '' }],
  ['CodeCommandListSchema', { commands: [command] }, { commands: [{}] }],
  ['PushCardSchema', push, { ...push, commits: [] }],
  ['PullCardSchema', pull, push],
  ['CommandCardSchema', risky, { ...risky, reasons: [] }],
  ['CodeAskKindSchema', 'pull', 'force'],
  ['CodeAskStateSchema', 'used', 'always'],
  ['CodeDigestSchema', digest, digest.slice(1)],
  ['CodeAskSchema', asks[0], { ...asks[0], card: pull }],
  ['CodeAskListSchema', { asks }, { asks: [risky] }],
  ['CodeAskAnswerSchema', { choice: 'refuse', digest }, { choice: 'allow' }],
  ['CodeCommentSchema', comment, { ...comment, line: 0 }],
  ['CodeCommentListSchema', { comments: [comment] }, []],
  [
    'CodeCommentRequestSchema',
    { path: 'a', line: 1, lineText: '', text: 'x', sendTo: 'builder' },
    { path: 'a', line: 1, lineText: '', text: ' ', sendTo: null },
  ],
  ['CodeCommentPatchSchema', { sendTo: 'builder' }, { resolved: true, sendTo: 'builder' }],
  [
    'CodePresenceSchema',
    { agents: [{ agentId: 'builder', path: 'a', line: null, at }] },
    { agents: [{ agentId: 'builder', path: 'a', line: 0, at }] },
  ],
  ['CodeFileNamesSchema', { files: ['src/a.ts'], cut: null }, { files: [''], cut: null }],
  ['CodeSearchQuerySchema', { text: 'a b', case: '1' }, { text: 'a\nb' }],
  ['CodeSearchHitSchema', hit, { ...hit, column: 0 }],
  [
    'CodeSearchSchema',
    { files: [{ path: 'src/a.ts', hits: [hit] }], cut: 'Too many.' },
    { files: [{ path: 'src/a.ts', hits: [] }], cut: null },
  ],
  ['CodeRunChangesSchema', runChanges, { ...runChanges, state: 'gone' }],
  [
    'CodeRunFileSchema',
    { folder: 'agent:builder', path: 'src/a.ts' },
    { folder: 'builder', path: 'src/a.ts' },
  ],
  ['CodeRunDiffSchema', { path: 'a', diff: '', why: null }, { path: 'a', diff: '' }],
  ['CodeRunChangesRequestSchema', { to: 'undone' }, { to: 'changed' }],
  ['CodeAboutRequestSchema', about, { ...about, path: null }],
  [
    'CodeAboutPartSchema',
    { kind: 'code', folder, name: 'score', worksIn: folder, path: 'a', lines: { from: 1, to: 1 } },
    { kind: 'code', folder, name: 'score', worksIn: folder, path: 'a', lines: { from: 2, to: 1 } },
  ],
  [
    'CodeFolderAgentsSchema',
    { agents: [{ agentId: 'builder', can: 'read' }] },
    { agents: [{ agentId: 'builder', can: 'none' }] },
  ],
  ['CodeReviewRequestSchema', reviewed, { ...reviewed, base: '-x' }],
  ['CodeReviewSchema', review, reviewed],
  ['CodeReviewListSchema', { reviews: [review] }, {}],
  ['CodeCommandRestSchema', rest, { ...rest, from: -1 }],
  ['CodeThingChangedSchema', codeThingChanged, { ...codeThingChanged, state: 'open' }],
  ['CodeFolderChangedSchema', { folder }, { folder: 'builder' }],
] as const satisfies ReadonlyArray<readonly [keyof typeof contract, unknown, unknown]>
