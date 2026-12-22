import type { ScoreDb } from './db/index.ts'
import { writeAgentStyle } from './domain/agents.ts'
import { insertProvider } from './domain/model-providers.ts'
import { createRepeating } from './domain/repeating/store.ts'
import { insertScoreAgent } from './domain/score-agents/store.ts'
import { createTask } from './domain/score-tasks/store.ts'
import { isIdTaken } from './engines/engine-of.ts'
import { McpAccessStore } from './mcp/access.ts'

// Two Score agents with work of their own for fake mode with SCORE_E2E_SEED_WORK=1 (RT.R5-7): two repeating jobs, one of which
// missed its times while nothing ran, and four tasks, one waiting for another. They start when the person starts them.

const MODELS = 'seed-models'
const AGENTS = [
  { id: 'writer', name: 'Writer', role: 'Writes notes', color: '#19C39A', shape: 'hexagon' },
  { id: 'tester', name: 'Tester', role: 'Checks the work', color: '#2F6BFF', shape: 'square' },
] as const

/** Once: a second start finds the provider and changes nothing. */
export function seedScoreWork(db: ScoreDb, now: Date): void {
  const at = now.toISOString()
  const earlier = new Date(now.getTime() - 3 * 86_400_000).toISOString()
  const made = db.tx((sqlite) => {
    if (AGENTS.some(({ id }) => isIdTaken(sqlite, id))) return false
    const provider = {
      ...{ id: MODELS, kind: 'openai-compatible' as const, label: 'Made-up models' },
      ...{ baseUrl: 'http://127.0.0.1:9/v1', local: true, pricing: 'none' as const },
    }
    if (!insertProvider(sqlite, provider, at)) return false
    for (const { id, name, role, color, shape } of AGENTS) {
      const model = { providerId: MODELS, model: 'fake-large' }
      insertScoreAgent(sqlite, { id, name, role, model, effort: null, fallbacks: [] }, at)
      writeAgentStyle(sqlite, id, { color, shape }, at)
    }
    const daily = { schedule: '0 9 * * *', timezone: 'UTC' }
    const summary = { title: 'Morning summary', prompt: 'Sum up what happened yesterday.' }
    createRepeating(sqlite, 'writer', { ...daily, ...summary }, earlier)
    const links = { title: 'Weekly link check', prompt: 'Check the links in the notes.' }
    createRepeating(sqlite, 'tester', { ...links, schedule: '0 9 * * 1', timezone: 'UTC' }, at)
    const task = (title: string, assignee: string, body: string, dependsOn: string[] = []) =>
      createTask(
        sqlite,
        { title, assignee, body, dependsOn, createdBy: 'you', origin: 'person', wanted: false },
        at,
      ).task.id
    const draft = task('Draft the release notes', 'writer', '[fake:task finish]')
    task('Check the release notes', 'tester', '[fake:task finish]', [draft])
    task('Clean the build folder', 'tester', '[fake:slow]')
    task('Plan the next release', 'writer', '[fake:task block]')
    return true
  })
  if (!made) return
  // Without these an agent can't say itself how its task ends.
  const access = new McpAccessStore(db)
  for (const { id } of AGENTS) access.patch(id, { enabled: true, writesEnabled: true })
}
