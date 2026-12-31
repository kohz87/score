import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { split } from '../../../domain/engine/command-check/split.ts'
import { onlyReads } from '../asks/only-reads.ts'

// What a coding program may have read without Score seeing it. The steps that surely bring words from outside mark their chat
// (domain/connector-sign-in/strangers.ts); here is what only may have. Then the person decides about a note.
//
// Not known to Score, and not covered: words of strangers in a file of the project, or that the person pasted; a file that a command
// in the closed box or a tool of the program read; what a package brought that was installed there.

/** Of a longer one the end isn't stored (`translate-events.ts`), so it can't be judged. */
const WHOLE_BYTES = 2_000
/** Codex hands each command to a shell, as one word and nothing after it: `/bin/bash -lc "rg foo"`. */
const IN_SHELL = /^(?:\/[\w./-]+\/)?(?:bash|sh|zsh) -l?c (?:'[^']*'|"(?:[^"\\]|\\.)*"|[\w./-]+)$/s

/** Whether a command surely reads files only. */
function looksOnly(command: string): boolean {
  if (Buffer.byteLength(command) > WHOLE_BYTES) return false
  const [shell] = IN_SHELL.test(command) ? split(command).programs : []
  return onlyReads(shell?.args[1] ?? command)
}

const StepRow = z.object({ tool: z.string(), preview: z.string().nullable() })

/**
 * Whether a program in this chat ran something that could reach the internet: a command outside the closed box of its turn that does
 * more than look at files, or, with Codex, agents of its own, whose steps it doesn't tell.
 */
export function mayHoldOutside(sqlite: DatabaseSync, jobId: string): boolean {
  const steps = sqlite
    .prepare(
      `SELECT DISTINCT t.tool, t.preview FROM message_runs m JOIN runs r ON r.id = m.run_id JOIN tool_calls t ON t.run_id = r.id
       WHERE m.job_id = ? AND r.runtime IN ('claude-code', 'codex')
         AND (t.tool GLOB 'subagents.*' OR t.tool IN ('Bash', 'Monitor') AND NOT (
           EXISTS (SELECT 1 FROM coding_box_runs b WHERE b.run_id = t.run_id)
           AND NOT EXISTS (SELECT 1 FROM coding_box_left l WHERE l.run_id = t.run_id AND l.tool_use_id = t.call_id)))`,
    )
    .iterate(jobId)
  for (const step of steps) {
    const { tool, preview } = StepRow.parse(step)
    if (tool !== 'Bash' || !looksOnly(preview ?? '')) return true
  }
  return false
}
