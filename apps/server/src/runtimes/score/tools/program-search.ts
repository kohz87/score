import type { ScoreDb } from '../../../db/index.ts'
import { addSearchTokens } from '../../../domain/coding-tokens.ts'
import type { ProgramSearch, ProgramSearchProblem } from '../../../domain/web-search/program.ts'
import { redactKeys } from '../../../redact-keys.ts'
import { programAnswer } from '../program-answer.ts'
import { unlessAborted } from '../read-reply.ts'
import type { ToolResult } from './types.ts'

// One web search through Codex on the person's ChatGPT plan (RT.R3-30). It costs no money, so no spending limit is asked and no
// paid call is booked: what the plan was used for is counted with the tokens of the coding programs.

const IN_SETTINGS = 'in Settings, Connections, Web search'
export const PROGRAM_SAID: Readonly<Record<ProgramSearchProblem, string>> = {
  not_installed: `Codex isn’t installed on this computer, so it didn’t search. A person can install it, or choose another search ${IN_SETTINGS}.`,
  too_old: `This version of Codex is too old to search for Score. A person can update it, or choose another search ${IN_SETTINGS}.`,
  cant_limit: `Score can’t make sure that this version of Codex only searches, so it didn’t start it. A person can choose another search ${IN_SETTINGS}.`,
  signed_out: `Codex isn’t signed in, so it didn’t search. A person can sign in with ChatGPT ${IN_SETTINGS}.`,
  other_sign_in: `Codex isn’t signed in with ChatGPT but in another way, which could cost money, so it didn’t search. A person can sign in with ChatGPT, or choose another search ${IN_SETTINGS}.`,
  unknown: `Codex didn’t say whether it is signed in, so Score didn’t search. A person can check it ${IN_SETTINGS}.`,
  quota: `The ChatGPT plan has nothing left for Codex right now, so it didn’t search. Try again later. A person can choose another search ${IN_SETTINGS}.`,
  not_only_search:
    'Codex did something other than searching, so Score stopped it and kept nothing of its answer.',
  timeout: 'The search took too long.',
  failed: 'Codex couldn’t finish the search. Try again.',
}

export async function searchThroughProgram(
  parts: { db: ScoreDb; program: ProgramSearch; toolText(this: void, bytes: Buffer): string },
  runId: string,
  query: string,
  halt: AbortSignal,
): Promise<ToolResult> {
  const { db, program, toolText } = parts
  // The program may take a moment to end; its place and its folder are kept until then, and nobody waits for that here.
  const answer = await unlessAborted(halt, program.search(redactKeys(query), halt))
  const { tokens } = answer
  if (tokens) db.tx((sqlite) => addSearchTokens(sqlite, runId, tokens))
  if (answer.problem !== null) return { state: 'error', text: PROGRAM_SAID[answer.problem] }
  const made = programAnswer(answer.summary, answer.pages)
  return made
    ? { state: 'ok', text: toolText(Buffer.from(made.text)), sources: made.sources }
    : { state: 'ok', text: 'Nothing was found for these words. Try others.' }
}
