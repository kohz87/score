import { randomUUID } from 'node:crypto'
import type { MessagePart } from '@score/contract'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { MessageRunSchema, reserveMessageRun } from '../../src/domain/message-runs.ts'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { freezeInput } from '../../src/domain/routing-admission.ts'
import { factsOf } from '../../src/knowledge/memory/lines.ts'
import { createMemoryTools } from '../../src/runtimes/score/tools/memory-tools.ts'
import { upsertSession } from '../../src/runtimes/score/transcript.ts'
import { AT } from '../score/engine-helpers.ts'
import { ownWorld, permission } from '../score/own-tools-helpers.ts'

// Chats of two agents in which words are followed as text: what a run was given is read from its real input and answers.

export const AGENTS = ['builder', 'reviewer'] as const
export const CHATS = ['direct-builder', 'direct-reviewer', 'notes', 'team'] as const
export const wordsIn = (text: string) => text.match(/(?:MAIL|PAGE)\d+x/g) ?? []

export async function wordWorld() {
  const w = await ownWorld()
  const { db, ingest, vault, handlers } = w
  let clock = Date.parse(AT)
  const now = () => new Date((clock += 1000)).toISOString()
  w.access.patch('reviewer', { enabled: true, writesEnabled: true })
  db.tx((sqlite) => {
    const members = ['lead', ...AGENTS]
    insertRoom(sqlite, { id: 'team', name: 'team', kind: 'room', leadAgentId: 'lead', members }, AT)
    sqlite.prepare("UPDATE rooms SET role = 'room' WHERE role = 'team'").run()
    sqlite.prepare("UPDATE rooms SET role = 'team' WHERE id = 'team'").run()
    const agent = sqlite.prepare("INSERT OR IGNORE INTO agents_proj (id, detail) VALUES (?, '{}')")
    for (const id of AGENTS) agent.run(id)
  })
  const board = await w.boards.make('Board')
  const jobOf = (chat: string) => defaultJobId(db.sqlite, chat)!
  /** What each agent was given in each job, and what it can pass on. */
  const known = new Map<string, Set<string>>()
  const knownTo = (agent: string, chat: string) => {
    const key = `${agent} ${chat}`
    if (!known.has(key)) known.set(key, new Set())
    return known.get(key)!
  }
  const runs = new Map<string, string>()
  const inRoom = (agent: string, chat: string) =>
    !chat.startsWith('direct-') || chat === `direct-${agent}`
  const say = (agent: string, chat: string, about: string) =>
    `${about} ${[...knownTo(agent, chat)].join(' ')}`.trim()
  const post = (chat: string, parts: MessagePart[], agentId?: string) => {
    const id = randomUUID()
    db.tx((sqlite) =>
      storeMessage(
        sqlite,
        {
          ...{ id, roomId: chat, to: [], parts, refs: [], streaming: false, createdAt: now() },
          author: agentId === undefined ? { kind: 'you' } : { kind: 'agent', agentId },
          jobId: jobOf(chat),
        },
        now(),
      ),
    )
    return id
  }

  /** A turn as the dispatcher begins one: its input is frozen from what stands in the chat. Ends with the agent's reply. */
  async function turn(agentId: string, chat: string, parts: MessagePart[]): Promise<void> {
    const parentMessageId = post(chat, parts)
    const jobId = jobOf(chat)
    const text = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n')
    db.tx((sqlite) =>
      reserveMessageRun(
        sqlite,
        {
          ...{ parentMessageId, chainId: parentMessageId, hop: 0, roomId: chat, agentId },
          ...{ input: text, agents: [...AGENTS] },
        },
        now(),
      ),
    )
    const read = () =>
      MessageRunSchema.parse(
        db.sqlite
          .prepare('SELECT * FROM message_runs WHERE parent_message_id = ?')
          .get(parentMessageId),
      )
    await freezeInput(ingest, read())
    const { admission_input: input, turn_id: turnId } = read()
    for (const word of wordsIn(input!)) knownTo(agentId, chat).add(word)
    const key = `${agentId} ${chat}`
    if (!runs.has(key)) {
      const [runId, sessionId] = [`sr_${agentId}_${chat}`, `s-${agentId}-${chat}`]
      runs.set(key, runId)
      db.tx((sqlite) => {
        sqlite
          .prepare(
            `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, started_at, updated_at, runtime)
             VALUES (?, ?, 'score', ?, ?, 'running', ?, ?, 'score')`,
          )
          .run(runId, agentId, `turn-${runId}`, sessionId, AT, AT)
        upsertSession(sqlite, { agentId, sessionId, roomId: chat, jobId }, AT)
      })
    }
    db.sqlite.prepare("UPDATE message_runs SET state = 'completed' WHERE turn_id = ?").run(turnId)
    post(chat, [{ kind: 'text', text: say(agentId, chat, 'I know') }], agentId)
  }
  const memory = createMemoryTools({
    ...{ db, now: () => clock, vault: () => vault },
    toolText: (bytes) => String(bytes),
  })
  /** What an agent has in its folder, fact by fact. */
  const facts = (agentId: string) =>
    db.read((sqlite) => vault.memoryOf(sqlite, agentId))!.files.flatMap(({ body }) => factsOf(body))
  return {
    ...{ facts },
    ...{ w, db, vault, handlers, ingest, now, jobOf, knownTo, inRoom, say, post, turn, board },
    /** One call of one of Score's own tools by the agent's run in that chat. What it reads, it knows. */
    async call(agentId: string, chat: string, name: string, args: Record<string, unknown>) {
      const runId = runs.get(`${agentId} ${chat}`)!
      const allowed = permission(name, args, { runId, agentId })
      const runner = name === 'remember' ? memory : w.runner
      const said = await runner.run(allowed, new AbortController().signal)
      for (const word of wordsIn(said.text)) knownTo(agentId, chat).add(word)
      return said
    },
    runOf: (agentId: string, chat: string) => runs.get(`${agentId} ${chat}`),
  }
}
