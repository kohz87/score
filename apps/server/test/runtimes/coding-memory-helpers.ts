import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { claimFolder } from '../../src/knowledge/memory/places.ts'
import { joinCodingMemory } from '../../src/start-server-coding.ts'
import { factsIn, vaultOf } from '../score/memory-tools-helpers.ts'
import { addAgent, coding, db, dir, finished, ingest, makeRoom, rebootWith, replies, runs, say, setEnv } from './coding-runtime-helpers.ts' // prettier-ignore

// A coding agent with its notes in Knowledge, in the real service with a program made up in `fake-notes.mjs`.

export const NEW_ENOUGH = { 'claude-code': '2.1.355', codex: '0.170.0' } as const
export type Program = keyof typeof NEW_ENOUGH
export type Step = Record<string, unknown>

/** Joined by what the server joins it with. */
export async function joined(options: { program?: Program; version?: string } = {}) {
  const vault = await vaultOf({ db, ingest })
  const { program = 'claude-code' } = options
  let notesOf: (agentId: string) => string = () => ''
  await rebootWith({
    version: options.version ?? NEW_ENOUGH[program],
    memory: (agentId) => notesOf(agentId),
  })
  notesOf = joinCodingMemory(coding, db, vault)
  return vault
}
export async function coder(program: Program = 'claude-code', over: Record<string, unknown> = {}) {
  const vault = await joined({ program })
  await addAgent({ runtime: program, ...over })
  db.tx((sqlite) => claimFolder(sqlite, vault.vault, 'coder'))
  await makeRoom()
  return vault
}
export function script(steps: Step[]): void {
  const file = join(dir, 'notes.json')
  writeFileSync(file, JSON.stringify(steps))
  setEnv('SCORE_CODING_FAKE_NOTES', file)
}
/** One turn of these steps; what the program heard, call by call. */
export async function turn(steps: Step[], agentId = 'coder'): Promise<string[]> {
  script(steps)
  const before = runs().length
  await say(`@${agentId} [notes]`)
  await finished(before + 1)
  const text = replies()
    .at(-1)!
    .parts.find((part) => part.kind === 'text')
  return text?.kind === 'text' ? text.text.split('\n') : []
}
export const facts = (agentId = 'coder') => factsIn({ db, ingest }, agentId)
export const waiting = () =>
  db.sqlite.prepare('SELECT agent_id, kind, note, text FROM memory_suggestions').all()
export const steps = () =>
  db.sqlite.prepare("SELECT tool, preview, status FROM tool_calls WHERE tool = 'memory' ORDER BY rowid").all() // prettier-ignore
