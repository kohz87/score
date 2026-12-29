import type { GoalView } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { goalProjectId, projectFolder } from '../workspaces.ts'
import { codingFolderOf, isCodingId } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { roomMembers } from '../exchanges/actions.ts'
import { whoWorks } from '../exchanges/who-works.ts'
import { assertRoomFree } from '../orchestration/ownership.ts'
import { nameOf } from '../plain-names.ts'
import { roomRow } from '../rooms.ts'
import { agentsOf, onTheList, type KnownAgents } from './orders.ts'
import { goalEvent, goalRow, newestOrders, noteGone, ordersInForce, roomOfGoal, updateGoal, writeOrders, type Gone, type GoalRow } from './store.ts' // prettier-ignore

// A goal in a room (decision 257). Its agents work beside the room, so what the room changes meanwhile touches the goal only where an
// agent of the card leaves. Whoever joins later isn't on the card, and an agent from outside is on it for this goal only.

/** Who is on a new card: every member that can work on a goal. The lead starts when it is one of them, else the first. */
export function membersFor(
  sqlite: DatabaseSync,
  roomId: string,
  able: readonly string[],
): { starts: string | null; others: string[] } {
  const members = roomMembers(sqlite, roomId).filter((id) => able.includes(id))
  const lead = roomRow(sqlite, roomId).lead_agent_id
  const starts = lead !== null && members.includes(lead) ? lead : (members[0] ?? null)
  return { starts, others: members.filter((id) => id !== starts) }
}

/** Agents that are at work in the chat, or wait there for the person, would write into it beside the goal. */
export function assertChatIsFree(sqlite: DatabaseSync, goal: GoalRow): void {
  if (!roomOfGoal(sqlite, goal)) return
  if (roomRow(sqlite, goal.room_id).archived === 1)
    throw new HttpError(409, 'conflict', 'This room is archived. Unarchive it, then press Start.')
  assertRoomFree(sqlite, goal.room_id, 'message.post')
  if (whoWorks(sqlite, goal.job_id) !== null)
    throw new HttpError(
      409,
      'conflict',
      'Agents are still at work in this chat. Wait for them or stop them, then press Start.',
    )
}

/** Whoever started before has left, and the newest card still names them. */
export const leftStarter = (sqlite: DatabaseSync, goal: GoalRow): Gone | null => {
  const { starts } = newestOrders(sqlite, goal.id).orders
  return goal.gone.find(({ agentId }) => agentId === starts) ?? null
}
const LEFT = { room: 'left the room', team: 'was removed from the team' } as const
export const leftWords = ({ name, from }: Gone): string => `${name} ${LEFT[from]}`

export function assertNotLeft(sqlite: DatabaseSync, goal: GoalRow): void {
  const left = leftStarter(sqlite, goal)
  if (left)
    throw new HttpError(
      409,
      'conflict',
      `${leftWords(left)}. Choose who takes over, or end the goal.`,
    )
}

/** Only the person puts somebody back who has left: by their name on the card. */
export const backAgain = (gone: readonly Gone[], added: readonly string[]): Gone[] =>
  gone.filter(({ agentId }) => !added.includes(agentId))

/** Not started yet: the card goes on without them. When nobody else is on it, the person has to put somebody there first. */
function offTheCard(sqlite: DatabaseSync, goal: GoalRow, left: Gone, now: string): void {
  const { agentId } = left
  const { orders } = newestOrders(sqlite, goal.id)
  const { agents } = onTheList(orders, agentsOf(sqlite, goal.id))
  const next = agents.find((one) => one.agentId !== agentId)
  const starts = orders.starts === agentId ? (next?.agentId ?? agentId) : orders.starts
  const added = orders.added.filter((id) => id !== agentId && id !== starts)
  if (!next && orders.starts === agentId) noteGone(sqlite, goal.id, [...goal.gone, left])
  writeOrders(sqlite, goal.id, { ...orders, starts, added }, now)
}

/**
 * An agent leaves a room, or the team and so every room. Goals there that have it on their card go on without it; when it was the
 * one who starts, they pause, and the person says who takes over. What it was working on is given back by the runner.
 */
export function leaveGoals(
  sqlite: DatabaseSync,
  { agentId, roomId }: { agentId: string; roomId: string | null },
  now: string,
): DomainEventDraft[] {
  const from = roomId === null ? ('team' as const) : ('room' as const)
  const rows = sqlite
    .prepare(
      `SELECT g.id FROM goals g JOIN rooms r ON r.id = g.room_id
       WHERE r.kind != 'direct' AND g.state != 'ended' AND (?1 IS NULL OR g.room_id = ?1)`,
    )
    .all(roomId)
  return rows.flatMap(({ id }) => {
    const goal = goalRow(sqlite, String(id))
    if (goal.gone.some((one) => one.agentId === agentId)) return []
    // Also one that isn't ready for work just now: later it would be on the card again without the person.
    const known = [{ agentId, name: nameOf(sqlite, agentId), label: '' }]
    const cards = [newestOrders(sqlite, goal.id), ordersInForce(sqlite, goal)]
    const isOnIt = cards.some(({ orders }) => onTheList(orders, known).agents.length > 0)
    if (!isOnIt) return []
    const version = goal.version + 1
    const left = { agentId, name: nameOf(sqlite, agentId), from, round: goal.round }
    if (goal.state === 'filling') {
      offTheCard(sqlite, goal, left, now)
      updateGoal(sqlite, goal.id, { version }, now)
      return [goalEvent(goal)]
    }
    noteGone(sqlite, goal.id, [...goal.gone, left])
    const paused =
      cards[0]!.orders.starts === agentId
        ? {
            ...{ state: 'paused' as const, paused_at: now, pause_reason: 'problem' as const },
            pause_note: `${leftWords(left)}, so the goal paused. Who takes over?`,
          }
        : {}
    updateGoal(sqlite, goal.id, { version, ...paused }, now)
    return [goalEvent(goal)]
  })
}

/** The room has another folder now, so each card that isn't at work in a copy yet shows it and asks for its Git. */
export const folderChanged = (sqlite: DatabaseSync, roomId: string): DomainEventDraft[] =>
  sqlite
    .prepare("SELECT id FROM goals WHERE room_id = ? AND state != 'ended' AND work_copy IS NULL")
    .all(roomId)
    .map(({ id }) => goalEvent(goalRow(sqlite, String(id))))

/** What the card shows of the room. */
export function roomView(
  sqlite: DatabaseSync,
  goal: GoalRow,
  known: KnownAgents,
): NonNullable<GoalView['room']> | null {
  const room = roomOfGoal(sqlite, goal)
  if (!room) return null
  const members = roomMembers(sqlite, room.id)
  const left = goal.state === 'paused' ? leftStarter(sqlite, goal) : null
  const { starts } = newestOrders(sqlite, goal.id).orders
  const ids = [...new Set([starts, ...known.map(({ agentId }) => agentId)])]
  const folders = ids.flatMap((agentId) => {
    const folder = folderFor(sqlite, goal, agentId)
    return folder ? [[agentId, folder] as const] : []
  })
  return {
    ...{ name: room.name, members },
    cannot: members.flatMap((id) => (isCodingId(sqlite, id) ? [] : [nameOf(sqlite, id)])),
    folders: Object.fromEntries(folders),
    left: left && { agentId: left.agentId, name: left.name, from: left.from },
  }
}

/** The project it works on when this agent starts; once there is a copy, the one that was copied. */
function folderFor(
  sqlite: DatabaseSync,
  goal: GoalRow,
  agentId: string,
): { path: string; owner: string | null } | null {
  const copy = goal.work_copy
    ? sqlite
        .prepare('SELECT chosen, source_ref FROM work_copies WHERE root = ?')
        .get(goal.work_copy)
    : undefined
  if (copy) {
    const [kind, owner] = String(copy['source_ref']).split(/:(.*)/s)
    return { path: String(copy['chosen']), owner: kind === 'agent' ? nameOf(sqlite, owner!) : null }
  }
  const id = goalProjectId(sqlite, { jobId: goal.job_id, agentId })
  const project = id === null ? null : projectFolder(sqlite, id)
  if (project) return { path: project.path, owner: null }
  const own = codingFolderOf(sqlite, agentId)
  return own === null ? null : { path: own, owner: nameOf(sqlite, agentId) }
}
