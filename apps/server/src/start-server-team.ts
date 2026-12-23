import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from './db/index.ts'
import { readAgentNames } from './domain/agents.ts'
import { ensureTeamRoom, syncTeamRoomMembers, teamRoomId } from './domain/team-room.ts'
import { HERMES, runtimeOfAgent } from './engines/engine-of.ts'
import type { DomainEventDraft, Ingest } from './hub/ingest.ts'

/** The profile that every Hermes has. Until RT.U1-15 it was taken for an agent also where there was no Hermes. */
const GHOST = 'default'

/** Takes that agent out of a home that never saw a Hermes. One of Score's or of a coding program with that id stays. */
export function removeGhost(sqlite: DatabaseSync, now: string): DomainEventDraft[] {
  if (!sqlite.prepare('SELECT 1 FROM agents_proj WHERE id = ?').get(GHOST)) return []
  if (runtimeOfAgent(sqlite, GHOST) !== HERMES) return []
  sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(GHOST)
  return syncTeamRoomMembers(sqlite, now, [GHOST])
}

/**
 * Makes the team room (PLAN 11.1b): at the start with the agents there are, or with the first one that comes. `list` also
 * warms the per-profile caches, so the first page after a restart doesn't wait ~15 s on cold Hermes reads.
 */
export async function startTeam(deps: {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  list(this: void): Promise<readonly { id: string }[]>
  /** No Hermes was ever here. */
  withoutHermes: boolean
}): Promise<void> {
  const { db, ingest, list, withoutHermes } = deps
  const submit = (apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]) =>
    ingest.submit({
      source: 'rooms',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })
  if (withoutHermes) await submit(removeGhost)
  const make = (ids: (sqlite: DatabaseSync) => readonly { id: string }[]) =>
    submit((sqlite, now) =>
      ensureTeamRoom(
        sqlite,
        ids(sqlite).map(({ id }) => id),
        now,
      ),
    )
  const agents = await list()
  await make(() => agents)
  if (db.read(teamRoomId) !== null) return
  const makeOfStored = async () => {
    await make(readAgentNames)
    if (db.read(teamRoomId) !== null) stop()
  }
  const stop = ingest.onCommitted((events) =>
    events.some(({ type }) => type === 'agent.updated') ? makeOfStored() : undefined,
  )
  // One that came while the list was read.
  await makeOfStored()
}
