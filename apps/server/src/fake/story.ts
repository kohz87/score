import type { ScoreDb } from '../db/index.ts'
import { insertRoom } from '../domain/rooms.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import type { EnginePort } from '../engines/registry.ts'
import { SCENES } from './story-replies.ts'

// Plays the live story of fake mode: it gives the team the tasks of `story-replies.ts`, as a person would, through the port.
// `SCORE_FAKE_SPEED` makes it faster, and with `SCORE_FAKE_LOOP` it is told again and again.

const ROOM = 'room-activity-feed'
const FIRST_MS = 2_000
const AGAIN_MS = 190_000

export interface StoryDeps {
  db: ScoreDb
  port: Pick<EnginePort, 'createTask' | 'taskAction'>
  speed: number
  loop: boolean
  onError(this: void, error: unknown): void
}

function roomFor(db: ScoreDb, at: string): string | undefined {
  return db.tx((sqlite) => {
    if (sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(ROOM)) return ROOM
    const here = SCENES.map(({ agentId }) => agentId).filter((id) => getScoreAgent(sqlite, id))
    const members = [...(getScoreAgent(sqlite, 'lead') ? ['lead'] : []), ...here]
    if (members.length === 0) return undefined
    const leadAgentId = members[0]!
    insertRoom(sqlite, { id: ROOM, name: '#activity-feed', kind: 'room', leadAgentId, members }, at)
    return ROOM
  })
}

/** Whether a task of an earlier round still waits: the story never asks for the same twice. */
const isOpen = (db: ScoreDb, title: string): boolean =>
  db.sqlite
    .prepare("SELECT 1 FROM score_tasks WHERE title = ? AND status NOT IN ('done', 'archived')")
    .get(title) !== undefined

async function tell({ db, port }: StoryDeps, round: string): Promise<void> {
  const roomId = roomFor(db, new Date().toISOString())
  let before: string | undefined
  for (const { title, body, agentId, follows } of SCENES) {
    if (isOpen(db, title) || !db.read((sqlite) => getScoreAgent(sqlite, agentId))) continue
    const { id } = await port.createTask(
      {
        ...{ title, body, assignee: agentId },
        ...(roomId === undefined ? {} : { roomId }),
        ...(before === undefined || !follows ? {} : { dependsOn: [before] }),
      },
      `story:${round}:${agentId}`,
    )
    await port.taskAction({ taskId: id, action: 'start' })
    before = id
  }
}

/** Begins after the start, and ends with `close`. */
export function startStory(deps: StoryDeps): { close(): Promise<void> } {
  const started = Date.now()
  let round = 0
  let telling: Promise<void> = Promise.resolve()
  let timer: NodeJS.Timeout | undefined
  const next = (ms: number) => {
    timer = setTimeout(() => {
      telling = tell(deps, `${started}:${round++}`).catch(deps.onError)
      if (deps.loop) next(AGAIN_MS / deps.speed)
    }, ms)
    timer.unref()
  }
  next(FIRST_MS / deps.speed)
  return {
    close() {
      clearTimeout(timer)
      return telling
    },
  }
}
