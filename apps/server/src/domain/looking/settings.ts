import {
  BRIEF_DEFAULTS,
  LOOK_DEFAULTS,
  LookingSettingsSchema,
  type BriefSettings,
  type LookingSettings,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { mainAgent } from '../main-agent/main.ts'
import { localTimeZone } from '../reports-time.ts'
import { nextLook } from './times.ts'

// What the person set for looking around and the morning brief (RT.U5-1, step C). The only SQL that writes `home_looking`.

const flag = z.literal([0, 1]).transform((value) => value === 1)
const RowSchema = z.object({
  agent_id: z.string(),
  look_on: flag,
  every_hours: z.int(),
  from_at: z.string(),
  to_at: z.string(),
  timezone: z.string(),
  usd_per_day: z.number(),
  provider_id: z.string().nullable(),
  model: z.string().nullable(),
  sources: z.string().transform((text): unknown => JSON.parse(text)),
  next_look_at: z.string().nullable(),
  brief_on: flag,
  brief_at: z.string(),
  brief_days: z.enum(['every', 'weekdays']),
  brief_timezone: z.string(),
  brief_telegram: flag,
  brief_since: z.string().nullable(),
})

export interface Looking {
  agentId: string
  look: LookingSettings
  brief: BriefSettings
  nextLookAt: string | null
  /** A brief that was due before this isn't given. */
  briefSince: string | null
}

const defaults = (agentId: string): Looking => ({
  agentId,
  look: { on: false, ...LOOK_DEFAULTS, timezone: localTimeZone(), model: null, sources: [] },
  brief: { on: false, ...BRIEF_DEFAULTS, timezone: localTimeZone(), telegram: false },
  nextLookAt: null,
  briefSince: null,
})

function readLooking(sqlite: DatabaseSync, agentId: string): Looking {
  const found = sqlite.prepare('SELECT * FROM home_looking WHERE agent_id = ?').get(agentId)
  if (!found) return defaults(agentId)
  const row = RowSchema.parse(found)
  return {
    agentId,
    look: LookingSettingsSchema.parse({
      ...{ on: row.look_on, everyHours: row.every_hours, from: row.from_at, to: row.to_at },
      ...{ timezone: row.timezone, usdPerDay: row.usd_per_day, sources: row.sources },
      model:
        row.provider_id === null || row.model === null
          ? null
          : { providerId: row.provider_id, model: row.model },
    }),
    brief: {
      ...{ on: row.brief_on, at: row.brief_at, days: row.brief_days },
      ...{ timezone: row.brief_timezone, telegram: row.brief_telegram },
    },
    nextLookAt: row.next_look_at,
    briefSince: row.brief_since,
  }
}

/** The settings of whoever is the main agent now; null: nobody is, and then nothing of this happens. */
export function lookingOfMain(sqlite: DatabaseSync): Looking | null {
  const main = mainAgent(sqlite)
  return main && readLooking(sqlite, main.agentId)
}

/** Sets what is given. What was missed until now stays missed: the times count from here. */
export function saveLooking(
  sqlite: DatabaseSync,
  agentId: string,
  change: { look?: LookingSettings | undefined; brief?: BriefSettings | undefined },
  now: string,
): void {
  const before = readLooking(sqlite, agentId)
  const { look, brief } = { look: change.look ?? before.look, brief: change.brief ?? before.brief }
  const next = !look.on ? null : change.look ? nextLook(look, new Date(now)) : before.nextLookAt
  const sameTime =
    before.brief.on && before.brief.at === brief.at && before.brief.timezone === brief.timezone
  const since = !brief.on ? null : sameTime ? before.briefSince : now
  sqlite
    .prepare(
      `INSERT OR REPLACE INTO home_looking (agent_id, look_on, every_hours, from_at, to_at, timezone, usd_per_day, provider_id,
         model, sources, next_look_at, brief_on, brief_at, brief_days, brief_timezone, brief_telegram, brief_since, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[agentId, Number(look.on), look.everyHours, look.from, look.to, look.timezone],
      ...[look.usdPerDay, look.model?.providerId ?? null, look.model?.model ?? null],
      ...[JSON.stringify([...new Set(look.sources)]), next, Number(brief.on), brief.at, brief.days],
      ...[brief.timezone, Number(brief.telegram), since, now],
    )
}

export const setNextLook = (sqlite: DatabaseSync, agentId: string, at: string): void =>
  void sqlite
    .prepare('UPDATE home_looking SET next_look_at = ? WHERE agent_id = ? AND look_on = 1')
    .run(at, agentId)

/** The computer's clock was ahead when this was set: then no brief would come until that time. */
export const pullBriefBack = (sqlite: DatabaseSync, now: string): void =>
  void sqlite.prepare('UPDATE home_looking SET brief_since = ?1 WHERE brief_since > ?1').run(now)

/**
 * Another main agent begins with both off, and so does this one when it is chosen again. What was suggested was the other's.
 * Its running turn ends at its next step, which asks for these settings.
 */
export function switchOffLooking(sqlite: DatabaseSync, now: string): void {
  sqlite
    .prepare(
      `UPDATE home_looking SET look_on = 0, next_look_at = NULL, brief_on = 0, brief_since = NULL, updated_at = ?
       WHERE look_on = 1 OR brief_on = 1`,
    )
    .run(now)
  sqlite
    .prepare("UPDATE home_suggestions SET state = 'over', ended_at = ? WHERE state = 'open'")
    .run(now)
}

/** For an agent that is removed: nobody who gets its id later begins with what was set for it. */
export function removeLooking(sqlite: DatabaseSync, agentId: string, now: string): void {
  sqlite.prepare('DELETE FROM home_looking WHERE agent_id = ?').run(agentId)
  sqlite
    .prepare(
      "UPDATE home_suggestions SET state = 'over', ended_at = ? WHERE state = 'open' AND agent_id = ?",
    )
    .run(now, agentId)
}
