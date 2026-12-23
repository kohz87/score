import type { DatabaseSync } from 'node:sqlite'
import { redact } from '../../redact.ts'
import { roomMembers } from './actions.ts'

/** More than these are counted, not named. */
const NAMED = 30
const ROLE_LENGTH = 80

interface Row {
  id: string
  name: string | null
  role: string | null
}

const oneLine = (text: string) => redact(text).replace(/\s+/g, ' ').trim().slice(0, ROLE_LENGTH)

/** `zz-two (Two, checks the work, leads this room)`: the id is what the tools and @names take. */
function described({ id, name, role }: Row, leads: boolean): string {
  const about = [
    name && name.toLowerCase() !== id.toLowerCase() ? oneLine(name) : '',
    role ? oneLine(role) : '',
    leads ? 'leads this room' : '',
  ].filter(Boolean)
  return about.length ? `${id} (${about.join(', ')})` : id
}

function list(rows: Row[], leadId: string | null): string {
  const named = rows.slice(0, NAMED).map((row) => described(row, row.id === leadId))
  const more = rows.length - named.length
  return [...named, ...(more ? [`and ${more} more`] : [])].join('; ')
}

/**
 * Who an agent can talk to, as it is when its turn is admitted: without this it knows only who wrote or was named. In a
 * one-to-one chat it can reach nobody, but it may be asked who is on the team.
 */
export function whoIsHere(sqlite: DatabaseSync, roomId: string, me: string): string {
  const { kind, lead } = sqlite
    .prepare('SELECT kind, lead_agent_id AS lead FROM rooms WHERE id = ?')
    .get(roomId) as { kind: string; lead: string | null }
  const team = sqlite
    .prepare(
      `SELECT id, json_extract(detail, '$.name') AS name, json_extract(detail, '$.role') AS role FROM agents_proj
       WHERE COALESCE(json_extract(detail, '$.lifecycle.state'), 'ready') NOT IN ('removed', 'deleting') ORDER BY id`,
    )
    .all() as unknown as Row[]
  if (kind === 'direct') {
    const others = team.filter(({ id }) => id !== me)
    return others.length
      ? `This is a one-to-one chat with the person: no other agent reads it. The team's other agents, whom you can talk to in a room: ${list(others, null)}.`
      : "This is a one-to-one chat with the person. You are the team's only agent."
  }
  const known = new Map(team.map((row) => [row.id, row]))
  const members = roomMembers(sqlite, roomId)
  const others = members
    .filter((id) => id !== me)
    .map((id) => known.get(id) ?? { id, name: null, role: null })
  const mine = lead === me ? ' You lead this room.' : ''
  return others.length
    ? `In this room besides you: the person, and these agents: ${list(others, lead)}.${mine}`
    : `In this room besides you: only the person, no other agent.${mine}`
}
