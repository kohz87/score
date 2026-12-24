import { z } from 'zod'

// Coding programs that were part of Score once (RT.CC-10). This file is the only place that knows them: stored agents, runs
// and prices keep their name, and nothing new can be made with one (scripts/past-programs-static.test.mjs).

export const PastProgramSchema = z.enum(['antigravity'])
export type PastProgram = z.infer<typeof PastProgramSchema>

/** What each is called wherever its past work is shown. */
export const PAST_PROGRAMS: Readonly<Record<PastProgram, string>> = { antigravity: 'Antigravity' }

export const isPastProgram = (value: unknown): value is PastProgram =>
  PastProgramSchema.safeParse(value).success

const noLonger = (program: PastProgram) => `${PAST_PROGRAMS[program]} is no longer part of Score.`

/** Why a request that names such a program is refused; undefined for any other value. */
export const pastProgramRefusal = (value: unknown): string | undefined =>
  isPastProgram(value) ? `${noLonger(value)} Make an agent with a Gemini key instead.` : undefined

/** What the person is told once, after Score removed the agents of such a program. */
export function pastAgentsRemoved(program: PastProgram, names: readonly string[]): string {
  const all = new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(names)
  return names.length === 1
    ? `${noLonger(program)} ${all} was removed; its chats are kept.`
    : `${noLonger(program)} ${all} were removed; their chats are kept.`
}

/** `GET /api/past-agents`: the news about removed agents, until the person has read it; null when there is none. */
export const PastAgentsSchema = z.object({ news: z.string().min(1).nullable() })
export type PastAgents = z.infer<typeof PastAgentsSchema>
