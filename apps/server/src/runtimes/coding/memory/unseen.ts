import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { split } from '../../../domain/engine/command-check/split.ts'
import { onlyReads } from '../asks/only-reads.ts'

// What a coding program may have read without Score seeing it. The steps that surely bring words from outside mark their chat
// (domain/connector-sign-in/strangers.ts); here is what only may have. Then the person decides about a note. What Score can't know
// at all is in docs/threats/agent-notes.md.

/** Of a longer one the end isn't stored (`translate-events.ts`), so it can't be judged. */
const WHOLE_BYTES = 2_000
/** Stands where something was taken out before it was stored: nobody can say any more what it was. */
const TAKEN_OUT = '[redacted]'
/** Codex hands each command to a shell, as one word and nothing after it: `/bin/bash -lc "rg foo"`. */
const IN_SHELL = /^(?:\/[\w./-]+\/)?(?:bash|sh|zsh) -l?c (?:'[^']*'|"(?:[^"\\]|\\.)*"|[\w./-]+)$/s
/** Bash opens a connection for a name below these. */
const CONNECTS = /\/dev\/(?:tcp|udp)\b/

const isWhole = (command: string) =>
  Buffer.byteLength(command) <= WHOLE_BYTES && !command.includes(TAKEN_OUT)

/** Whether a command surely reads files only. */
function looksOnly(stored: string): boolean {
  const [shell] = IN_SHELL.test(stored) ? split(stored).programs : []
  const command = shell?.args[1] ?? stored
  return (
    onlyReads(command) &&
    !CONNECTS.test(command) &&
    split(command).programs.every(
      ({ name, args, before }) =>
        // `GIT_EXTERNAL_DIFF=… git diff` starts a program, and so does a script of sed.
        before.length === 0 &&
        (name !== 'sed' ||
          (args[0] === '-n' &&
            /^[\d,$]*p$/.test(args[1] ?? '') &&
            !args.slice(2).some((arg) => arg.startsWith('-')))),
    )
  )
}

const StepRow = z.object({ tool: z.string(), preview: z.string().nullable(), boxed: z.int() })

/**
 * Whether a program in this chat ran something that could reach the internet: a command outside the closed box of its turn that does
 * more than look at files, one that isn't stored as it was, or agents of its own whose steps it doesn't tell.
 */
export function mayHoldOutside(sqlite: DatabaseSync, jobId: string): boolean {
  const steps = sqlite
    .prepare(
      `SELECT DISTINCT t.tool, t.preview,
         EXISTS (SELECT 1 FROM coding_box_runs b WHERE b.run_id = t.run_id)
           AND NOT EXISTS (SELECT 1 FROM coding_box_left l WHERE l.run_id = t.run_id AND l.tool_use_id = t.call_id) AS boxed
       FROM message_runs m JOIN runs r ON r.id = m.run_id JOIN tool_calls t ON t.run_id = r.id
       WHERE m.job_id = ? AND (r.runtime = 'codex' AND t.tool GLOB 'subagents.*'
         OR r.runtime = 'claude-code' AND t.tool IN ('Workflow', 'SendMessage')
         OR r.runtime IN ('claude-code', 'codex') AND t.tool IN ('Bash', 'Monitor'))`,
    )
    .iterate(jobId)
  for (const step of steps) {
    const { tool, preview, boxed } = StepRow.parse(step)
    if (tool !== 'Bash' && tool !== 'Monitor') return true
    const command = preview ?? ''
    if (!isWhole(command)) return true
    if (boxed === 0 && (tool === 'Monitor' || !looksOnly(command))) return true
  }
  return false
}
