import {
  PressSuggestionRequestSchema,
  PutHomeLookingRequestSchema,
  type Brief,
  type HomeLooking,
  type HomeLookingChoices,
  type Suggestion,
} from '@score/contract'
import { hereZone } from '../rules/looking-words.ts'

// What the made-up server of the tests answers about looking around, its suggestions and the brief.

const now = () => new Date().toISOString()
export const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: hereZone(), dateStyle: 'short' }).format(Date.now())

export const choices = (change: Partial<HomeLookingChoices> = {}): HomeLookingChoices => ({
  models: [
    { providerId: 'p1', model: 'small', connection: 'First', own: true },
    { providerId: 'p1', model: 'large', connection: 'First', own: true },
    { providerId: 'p2', model: 'other', connection: 'Second', own: false },
  ],
  cheapest: { providerId: 'p1', model: 'small' },
  sources: [
    { id: 'lists', label: 'Tasks, rooms, boards and apps' },
    { id: 'notes', label: 'Notes' },
    { id: 'mcp:mail', label: 'Mail' },
  ],
  ...change,
})
export const looking = (change: Partial<HomeLooking> = {}): HomeLooking => ({
  agentId: 'lead',
  look: {
    ...{ on: false, everyHours: 1, from: '08:00', to: '20:00', timezone: hereZone() },
    ...{ usdPerDay: 0.5, model: null, sources: [] },
  },
  brief: { on: false, at: '08:00', days: 'every', timezone: hereZone(), telegram: false },
  ...{ usedToday: 0, lookedAt: null, running: false, problem: null, limitReached: false },
  ...{ telegramLinked: false, today: null, suggestions: [] },
  ...change,
})
export const lookOn = (): HomeLooking['look'] => ({
  ...looking().look,
  on: true,
  model: { providerId: 'p1', model: 'small' },
  sources: ['lists'],
})
export const brief = (change: Partial<Brief> = {}): Brief => ({
  ...{ day: today(), at: now(), timezone: hereZone(), opening: null },
  since: new Date(Date.now() - 86_400_000).toISOString(),
  ...{ waits: [], failed: [], done: [], today: [], missing: [], unread: [] },
  more: { waits: 0, failed: 0, done: 0, today: 0 },
  ...change,
})
export const suggestion = (id: string, change: Partial<Suggestion> = {}): Suggestion => ({
  ...{ id, title: `Suggestion ${id}`, why: 'It waits since Monday.', at: now(), outside: false },
  source: { kind: 'task', label: 'Slow search', link: '/b/tasks' },
  action: { do: 'give', agentId: 'builder', title: `Look at ${id}`, text: `All of ${id}` },
  digest: `digest-${id}`,
  ...change,
})

export const lookServer = {
  main: null as HomeLooking | null,
  choices: choices(),
  /** The next writes are refused with this. */
  refuse: [] as { status: number; code: string; message: string }[],
  puts: [] as ReturnType<typeof PutHomeLookingRequestSchema.parse>[],
  presses: [] as { id: string; body: ReturnType<typeof PressSuggestionRequestSchema.parse> }[],
}
export function freshLooking() {
  Object.assign(lookServer, { main: looking(), choices: choices(), refuse: [], puts: [] })
  lookServer.presses = []
}

/** Null: another part of the made-up server answers. */
export function answerLooking(
  path: string,
  init: RequestInit | undefined,
  mainId: string | null,
  seq: number,
): Response | null {
  const view = () => ({
    asOfSeq: seq,
    main: mainId === null || !lookServer.main ? null : { ...lookServer.main, agentId: mainId },
  })
  if (path === '/api/home/looking/choices') return Response.json(lookServer.choices)
  const press = /^\/api\/home\/suggestions\/([^/]+)$/.exec(path)
  if (path !== '/api/home/looking' && !press) return null
  if (init?.method !== 'PUT' && init?.method !== 'POST') return Response.json(view())
  const body: unknown = JSON.parse(String(init.body))
  // Written down first: a refused one was sent too.
  if (press)
    lookServer.presses.push({ id: press[1]!, body: PressSuggestionRequestSchema.parse(body) })
  else lookServer.puts.push(PutHomeLookingRequestSchema.parse(body))
  const no = lookServer.refuse.shift()
  if (no)
    return Response.json({ error: { code: no.code, message: no.message } }, { status: no.status })
  const main = lookServer.main!
  if (press) {
    lookServer.main = {
      ...main,
      suggestions: main.suggestions.filter(({ id }) => id !== press[1]),
    }
    const { do: what } = lookServer.presses.at(-1)!.body
    return Response.json({ id: press[1], link: what === 'go' ? '/b/tasks' : null })
  }
  const { look, brief: next } = lookServer.puts.at(-1)!
  lookServer.main = { ...main, ...(look ? { look } : {}), ...(next ? { brief: next } : {}) }
  return Response.json(view())
}
