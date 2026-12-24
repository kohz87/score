import { HttpError } from '../errors.ts'
import { todayKey } from '../domain/reports.ts'
import { redactKeys } from '../redact-keys.ts'
import { claimFolder, SUMMARIES } from './memory/places.ts'
import type { KnowledgeVault } from './vault.ts'
import type { ScoreDb } from '../db/index.ts'

// PLAN 8.2 (decision 83): a compaction's summary becomes `Memory/<agent>/Chat summaries/<YYYY-MM-DD> <room>.md`, never
// overwritten. The agent reads it when it is needed (RT.U2-13).

/** The owner's time zone (GMT+8, no daylight saving); `SCORE_TIMEZONE` overrides it. */
export function memoryTimeZone(): string {
  return process.env.SCORE_TIMEZONE?.trim() || 'Asia/Singapore'
}

const MAX_SAME_DAY = 99

/** A room name as a file name: no path or link punctuation, one line, at most 60 characters. */
export function memoryFileLabel(roomName: string): string {
  const cleaned = roomName
    // Control characters can't be part of a file name.
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60)
    .trim()
  return cleaned === '' ? 'Room' : cleaned
}

export interface MemoryNoteInput {
  agentId: string
  roomName: string
  sessionId: string
  summary: string
  now: number
}

/** What a summary is as a note: its name in the agent's folder without a number, its properties and its text. */
export function summaryNote(input: MemoryNoteInput) {
  const day = todayKey(input.now, memoryTimeZone())
  return {
    note: `${SUMMARIES}/${day} ${memoryFileLabel(redactKeys(input.roomName))}`,
    frontmatter: {
      date: day,
      agent: input.agentId,
      room: redactKeys(input.roomName),
      session: input.sessionId,
      source: 'compaction',
    },
    text: redactKeys(`${input.summary.trim()}\n`),
  }
}

/**
 * Writes the note and returns its path. A second summary on the same day gets ` (2)`, ` (3)`, … so nothing is ever
 * overwritten. Throws when the vault refuses.
 */
export async function saveMemoryNote(
  { vault, db }: { vault: KnowledgeVault; db: ScoreDb },
  agentId: string,
  note: Pick<ReturnType<typeof summaryNote>, 'note' | 'text'> & {
    frontmatter: Record<string, unknown>
  },
): Promise<string> {
  const folder = db.tx((sqlite) => claimFolder(sqlite, vault.vault, agentId))
  for (let n = 1; n <= MAX_SAME_DAY; n++) {
    const rel = `${folder}/${note.note}${n === 1 ? '' : ` (${n})`}.md`
    try {
      const request = { body: note.text, frontmatter: note.frontmatter, etag: null }
      return (await vault.writeNote(rel, request, { agentId })).path
    } catch (error) {
      if (error instanceof HttpError && error.code === 'exists') continue
      throw error
    }
  }
  throw new Error('Too many memory notes for one room on one day')
}
