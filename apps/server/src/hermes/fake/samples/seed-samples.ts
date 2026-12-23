import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { MessagePart } from '@score/contract'
import type { ScoreDb } from '../../../db/index.ts'
import { insertApproval } from '../../../domain/approvals.ts'
import { approvalMessage, reserveMessageRun } from '../../../domain/message-runs.ts'
import { requestRunQuestion } from '../../../domain/questions.ts'
import { insertRoom } from '../../../domain/rooms.ts'
import type { MediaStore } from '../../../media/store.ts'
import type { FakePort } from '../fake-port.ts'
import { iso, pendingTurn, startTurn } from '../team-seed-helpers.ts'
import { CODE_DIFF, CODE_FIRST, CODE_SECOND, CODE_SIZES } from './sample-code.ts'
import { sampleFiles, type SampleFile } from './sample-files.ts'
import { folderFiles, seedFolders } from './sample-folders.ts'
import {
  MARKDOWN_BASICS,
  MARKDOWN_HOSTILE,
  MARKDOWN_MATHS,
  MARKDOWN_TABLES,
  MARKDOWN_TEXTS,
  markdownPicture,
} from './sample-markdown.ts'
import { COSTS_PAGE, NOTES_PAGE } from './sample-pages.ts'
import { seedRequests } from './sample-requests.ts'
import { EVERY_STEP, storeEdit } from './sample-steps.ts'
import { answer, ask, closeTopic, finish, handOver, openTopic, type Topic } from './sample-turns.ts'

// RT.U1-11: a room and a one-to-one that show everything a chat can hold, for looking at with one's own eyes. Only with
// SCORE_DEMO_SAMPLES=1 in fake mode (config.ts); it takes a FakePort, which live mode never makes. The messages are
// stored once in a data folder: the mark in `meta` stays when the person deletes the room.

export const SAMPLES_ROOM = 'Rendering samples'
const MARK = 'demo_samples'
/** The page came later (RT.U1-17): a data folder that has the rest already gets it once. */
const PAGE_MARK = 'demo_samples_page'
/** So did the job with folders (RT.U1-18). */
const FOLDERS_MARK = 'demo_samples_folders'
/** And the chat with many permission requests (RT.U1-20). */
const REQUESTS_MARK = 'demo_samples_requests'
const FOLDER = 'samples'
/** The agent whose folder holds the files (the designer's is on another machine in fake mode). */
const OWNER = 'builder'

/** The fake folders last as long as the server: what is missing is written again at every start. */
async function writeFiles(port: FakePort, files: readonly SampleFile[]): Promise<void> {
  const { cwd } = await port.readWorkspaceConfig(OWNER)
  if (cwd === null) return
  for (const file of files) {
    const target = path.join(cwd, file.name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (!fs.existsSync(target)) fs.writeFileSync(target, file.bytes)
  }
}

type Uploads = ReadonlyMap<string, Extract<MessagePart, { kind: 'document' }>>

function upload(media: MediaStore, files: readonly SampleFile[]): Uploads {
  const parts = new Map<string, Extract<MessagePart, { kind: 'document' }>>()
  for (const file of files) {
    if (!file.upload) continue
    const stored = media.store(file.bytes, file.upload, file.name)
    parts.set(file.name, { kind: 'document', name: file.name, ...stored })
  }
  return parts
}

/** Uploaded where the store takes the kind, else the file in the agent's folder. */
const partOf = (uploads: Uploads, name: string): MessagePart =>
  uploads.get(name) ?? { kind: 'workspace', agentId: OWNER, path: `${FOLDER}/${name}` }

function seedMarkdown(sqlite: DatabaseSync, topic: Topic): void {
  answer(sqlite, topic, 'lead', 'Where are we with 2.4?', MARKDOWN_BASICS)
  answer(sqlite, topic, 'reviewer', 'Which queue library should we take?', MARKDOWN_TABLES)
  answer(sqlite, topic, 'designer', 'Do other languages come through?', MARKDOWN_TEXTS)
  answer(
    sqlite,
    topic,
    OWNER,
    'Can you show the chart?',
    markdownPicture(`${FOLDER}/jobs-chart.png`),
  )
  answer(sqlite, topic, 'reviewer', 'What was in that odd event?', MARKDOWN_HOSTILE)
}

function seedCode(sqlite: DatabaseSync, topic: Topic): void {
  answer(sqlite, topic, 'builder', 'Show me the page function.', CODE_FIRST)
  answer(sqlite, topic, 'builder', 'And the other files?', CODE_SECOND)
  answer(sqlite, topic, 'reviewer', 'What changed in the end?', CODE_DIFF)
  answer(sqlite, topic, 'builder', 'Give me the long ones too.', CODE_SIZES)
}

function seedFiles(
  sqlite: DatabaseSync,
  media: MediaStore,
  topic: Topic,
  uploads: Uploads,
  names: string[],
): void {
  answer(
    sqlite,
    topic,
    OWNER,
    'Hand me everything you made, please.',
    `Here they are. The page is also in my folder: [jobs-this-week.html](workspace://${FOLDER}/jobs-this-week.html).`,
  )
  const half = Math.ceil(names.length / 2)
  for (const part of [names.slice(0, half), names.slice(half)])
    handOver(
      sqlite,
      media,
      topic,
      OWNER,
      part.map((name) => partOf(uploads, name)),
    )
}

function seedSteps(sqlite: DatabaseSync, topic: Topic): void {
  const runId = answer(
    sqlite,
    topic,
    'builder',
    'Fix the cursor, and check for the same mistake elsewhere.',
    'Fixed. Two events in one millisecond now both come through. The audit log has the same mistake; shall I go on?',
    { steps: EVERY_STEP },
  )
  storeEdit(sqlite, 'builder', runId, iso(topic.clock))
  answer(
    sqlite,
    topic,
    'lead',
    'Plan the rest first.',
    'This is how I would split it:\n\n- [ ] @builder Fix the audit log\n- [ ] @reviewer Check both cursors\n- [ ] @designer Draw the empty state',
    { planFirst: true },
  )
}

function seedEndings(sqlite: DatabaseSync, topic: Topic): void {
  answer(
    sqlite,
    topic,
    'designer',
    'Draw three versions of the empty state.',
    'The first one is a quiet line with a',
    { status: 'cancelled' },
  )
  answer(sqlite, topic, 'reviewer', 'Check the export too.', 'I started with the export and', {
    status: 'failed',
    error: 'the model stopped answering (503)',
  })
  // The summary of the messages above, written by a turn of its own.
  const { runId, messageId } = ask(sqlite, topic, 'lead', 'Carry on with a shorter history.')
  finish(sqlite, topic, runId, 'Will do. I keep the decisions and drop the rest.')
  reserveMessageRun(
    sqlite,
    {
      parentMessageId: messageId,
      roomId: topic.roomId,
      agentId: 'lead',
      chainId: messageId,
      hop: 0,
      input: 'Summarise',
      agents: ['lead'],
      retryNonce: 'summary',
      purpose: 'summary',
    },
    iso(topic.clock),
  )
  const summaryRun = `${runId}_summary`
  const turn = pendingTurn(sqlite, topic.jobId, 'lead')
  startTurn(sqlite, turn, 'lead', summaryRun, iso((topic.clock += 20_000)))
  finish(
    sqlite,
    topic,
    summaryRun,
    '**Decided:** the cursor is `(created_at, id)`.\n\n**Open:** the empty state, and the export that failed.',
  )
}

function seedCommandCard(sqlite: DatabaseSync, topic: Topic): void {
  const { runId } = ask(sqlite, topic, 'builder', 'Install what the feed needs.', {
    status: 'waiting_for_approval',
  })
  const at = iso((topic.clock += 20_000))
  const approvalId = insertApproval(sqlite, {
    origin: 'score-run',
    stage: 'human',
    target_kind: 'run_request',
    visible: 1,
    profile: 'builder',
    session_key: runId,
    run_id: runId,
    request_id: 'sample-command',
    description: 'May I install a package?\nThe feed needs ws for its socket.',
    command: 'pnpm --filter @score/web add ws@8 --save-exact',
    created_at: at,
    blocking: 'Only this command is waiting; the rest of the team can continue.',
  })
  approvalMessage(sqlite, approvalId, at)
}

function seedQuestionCard(sqlite: DatabaseSync, topic: Topic): void {
  const { runId } = ask(sqlite, topic, 'designer', 'Make the picture for the announcement.')
  requestRunQuestion(
    sqlite,
    {
      profile: 'designer',
      runId,
      promptId: 'sample-question',
      generation: null,
      question: 'Which size do you need for the announcement?',
      options: ['Wide, 1600 × 900', 'Square, 1080 × 1080', 'Both'],
      multiSelect: false,
      expiresAt: null,
    },
    iso((topic.clock += 20_000)),
  )
}

/** The last job of the room, so the page is the first thing seen. */
function seedPage(
  sqlite: DatabaseSync,
  media: MediaStore,
  uploads: Uploads,
  roomId: string,
  nowMs: number,
): void {
  const topic = openTopic(sqlite, roomId, 'page', 'A page', nowMs - 3 * MINUTE)
  answer(
    sqlite,
    topic,
    OWNER,
    'Write the release notes as a page I can print.',
    'Here they are. The page has no script, so it looks the same everywhere.',
  )
  handOver(sqlite, media, topic, OWNER, [partOf(uploads, NOTES_PAGE.name)])
  answer(
    sqlite,
    topic,
    OWNER,
    'And make me a page of what last week cost.',
    'Done. It shows the cost by day; the button changes it to the cost by agent.',
  )
  handOver(sqlite, media, topic, OWNER, [partOf(uploads, COSTS_PAGE.name)])
  closeTopic(sqlite, topic)
}

/** The one-to-one: a short mix of the same kinds. */
function seedDirect(
  sqlite: DatabaseSync,
  media: MediaStore,
  uploads: Uploads,
  startMs: number,
): void {
  const agentId = 'designer'
  const found = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(agentId) as { id: string } | undefined
  const roomId = found?.id ?? randomUUID()
  if (!found)
    insertRoom(
      sqlite,
      { id: roomId, name: agentId, kind: 'direct', leadAgentId: agentId, members: [agentId] },
      iso(startMs),
    )
  const topic = openTopic(sqlite, roomId, 'direct', SAMPLES_ROOM, startMs)
  answer(sqlite, topic, agentId, 'Where are we with 2.4?', MARKDOWN_BASICS)
  answer(sqlite, topic, agentId, 'Show me the page function.', CODE_FIRST, {
    steps: EVERY_STEP.slice(0, 3),
  })
  handOver(sqlite, media, topic, agentId, [
    { kind: 'text', text: 'And the page itself.' },
    partOf(uploads, 'jobs-this-week.html'),
    partOf(uploads, 'jobs.csv'),
  ])
  closeTopic(sqlite, topic)
}

const MINUTE = 60_000

function seedRoom(
  sqlite: DatabaseSync,
  media: MediaStore,
  uploads: Uploads,
  names: string[],
  nowMs: number,
): string {
  const roomId = randomUUID()
  const start = nowMs - 90 * MINUTE
  insertRoom(
    sqlite,
    {
      id: roomId,
      name: SAMPLES_ROOM,
      kind: 'room',
      leadAgentId: 'lead',
      members: ['lead', 'builder', 'reviewer', 'designer'],
      role: 'team',
    },
    iso(start - MINUTE),
  )
  const topics: [string, string, (topic: Topic) => void][] = [
    ['markdown', 'Markdown', (topic) => seedMarkdown(sqlite, topic)],
    ['code', 'Code', (topic) => seedCode(sqlite, topic)],
    [
      'maths',
      'Maths and diagrams',
      (topic) => {
        answer(sqlite, topic, 'lead', 'How is the average worked out?', MARKDOWN_MATHS)
      },
    ],
    ['files', 'Files', (topic) => seedFiles(sqlite, media, topic, uploads, names)],
    ['steps', 'Steps and a plan', (topic) => seedSteps(sqlite, topic)],
    ['endings', 'Stopped, failed and summed up', (topic) => seedEndings(sqlite, topic)],
  ]
  topics.forEach(([key, title, seed], index) => {
    const topic = openTopic(sqlite, roomId, key, title, start + index * 10 * MINUTE)
    seed(topic)
    closeTopic(sqlite, topic)
  })
  seedCommandCard(
    sqlite,
    openTopic(sqlite, roomId, 'command', 'A command waits', nowMs - 8 * MINUTE),
  )
  seedQuestionCard(
    sqlite,
    openTopic(sqlite, roomId, 'question', 'A question waits', nowMs - 5 * MINUTE),
  )
  return roomId
}

/** Resolves with whether the chats were stored now (false: this data folder has or had them). */
export async function seedSamples(
  { db, media, port }: { db: ScoreDb; media: MediaStore; port: FakePort },
  nowMs = Date.now(),
): Promise<boolean> {
  const files = sampleFiles()
  await writeFiles(port, [
    ...files.map((file) => ({ ...file, name: `${FOLDER}/${file.name}` })),
    ...folderFiles(),
  ])
  const marked = (key: string) =>
    db.sqlite.prepare('SELECT 1 FROM meta WHERE key = ?').get(key) !== undefined
  const mark = (sqlite: DatabaseSync, key: string) =>
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(key, iso(nowMs))
  const later = [FOLDERS_MARK, PAGE_MARK, REQUESTS_MARK].filter((key) => !marked(key))
  if (later.length === 0) return false
  const folders = (sqlite: DatabaseSync, roomId: string) =>
    seedFolders(sqlite, media, roomId, OWNER, nowMs - 6 * MINUTE)
  const pages = later.includes(PAGE_MARK) ? upload(media, [COSTS_PAGE, NOTES_PAGE]) : new Map()
  if (marked(MARK)) {
    db.tx((sqlite) => {
      for (const key of later) mark(sqlite, key)
      const room = sqlite.prepare('SELECT id FROM rooms WHERE name = ?').get(SAMPLES_ROOM) as
        { id: string } | undefined
      if (room && later.includes(FOLDERS_MARK)) folders(sqlite, room.id)
      if (room && later.includes(PAGE_MARK)) seedPage(sqlite, media, pages, room.id, nowMs)
      if (later.includes(REQUESTS_MARK)) seedRequests(sqlite, nowMs)
    })
    return false
  }
  const uploads = upload(media, files)
  // One write: a start that is cut off leaves nothing, and the next one begins again.
  db.tx((sqlite) => {
    mark(sqlite, MARK)
    mark(sqlite, PAGE_MARK)
    mark(sqlite, FOLDERS_MARK)
    mark(sqlite, REQUESTS_MARK)
    const roomId = seedRoom(
      sqlite,
      media,
      uploads,
      files.map((file) => file.name),
      nowMs,
    )
    folders(sqlite, roomId)
    seedRequests(sqlite, nowMs)
    seedPage(sqlite, media, pages, roomId, nowMs)
    seedDirect(sqlite, media, uploads, nowMs - 100 * MINUTE)
  })
  return true
}
