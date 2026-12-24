import type { DatabaseSync } from 'node:sqlite'
import { writeAgentStyle } from '../domain/agents.ts'
import { addNote } from '../domain/score-agents/memory.ts'
import { insertScoreAgent, saveProfileText } from '../domain/score-agents/store.ts'
import { exampleAgents, TEAM_MODEL, TEAM_PROVIDER } from './example-agents.ts'

// What an agent of fake mode's team is made of.

const NOTES = [
  ['person', 'Prefers short status updates.'],
  ['work', 'The test suite runs with pnpm test.'],
  ['work', 'Releases go out on Fridays.'],
] as const

export interface FakeMember {
  id: string
  name: string
  role: string
  style: Parameters<typeof writeAgentStyle>[2]
  persona: string
  instructions: string
  notes: readonly (readonly [about: 'person' | 'work', text: string])[]
}

export const exampleMembers = (): FakeMember[] =>
  exampleAgents().map(({ id, name, role, style }) => ({
    ...{ id, name, role, style, notes: NOTES },
    persona: `I am ${id}. ${role}.\n`,
    instructions: `# Rules for ${id}\n\n- Keep changes small.\n`,
  }))

export function makeMember(sqlite: DatabaseSync, member: FakeMember, at: string): void {
  const { id, name, role, style, persona, instructions, notes } = member
  const model = { providerId: TEAM_PROVIDER, model: TEAM_MODEL }
  insertScoreAgent(sqlite, { id, name, role, model, effort: null, fallbacks: [] }, at)
  writeAgentStyle(sqlite, id, style, at)
  if (persona) saveProfileText(sqlite, id, 'persona', persona, 0, at)
  if (instructions) saveProfileText(sqlite, id, 'instructions', instructions, 0, at)
  for (const [about, text] of notes)
    addNote(sqlite, { agentId: id, about, text, by: { kind: 'person' } }, at)
}
