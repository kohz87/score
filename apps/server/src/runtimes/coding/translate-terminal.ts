import { closeRunApprovals } from '../../domain/approval-runs.ts'
import { endSubagentsOfRun } from '../../domain/subagent-rows.ts'
import { keepCodingTokens } from '../../domain/coding-tokens.ts'
import { sizeHolds } from '../../domain/coding-context.ts'
import { completeRunMessage } from '../../domain/message-runs.ts'
import { endProgramTools } from '../../domain/open-tools.ts'
import { CODING_OUTPUT_BYTES, CODING_RESULT_BYTES } from '../../domain/orchestration/ops.ts'
import { applyCliTtft } from '../../domain/run-speed.ts'
import { notGiven, turnFiles } from '../../domain/turn-pictures.ts'
import { closeRunQuestions } from '../../domain/questions.ts'
import { recordRunResult } from '../../domain/workflows/verdict.ts'
import { readRun, runDraft, runLifecycle } from '../../domain/engine/run-records.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Observation } from '../../hub/ingest.ts'
import { redact, redactBounded } from '../../redact.ts'
import { setRun } from './translate-runs.ts'
import type { RunTranslation, TerminalInfo } from './translate-types.ts'

/** The run ended: record it and finish the room reply (hand-offs only after a clean finish). */
export function terminalObservation(
  translation: RunTranslation,
  info: TerminalInfo,
  key = 'terminal',
): Observation {
  const { runId, agentId } = translation
  return {
    source: `coding:${agentId}`,
    identity: `coding:${runId}:${key}`,
    apply({ sqlite, now }) {
      if (info.group === 'released') {
        sqlite.prepare('DELETE FROM coding_processes WHERE run_id = ?').run(runId)
        sqlite.prepare('DELETE FROM coding_process_members WHERE run_id = ?').run(runId)
      } else if (info.group === 'unconfirmed')
        sqlite.prepare('UPDATE coding_processes SET unresolved = 1 WHERE run_id = ?').run(runId)
      const row = readRun(sqlite, runId)
      if (runLifecycle.isTerminal(row.status)) return []
      const usage = translation.usage
      if (
        info.ownedResult &&
        info.status === 'completed' &&
        info.group !== 'unconfirmed' &&
        typeof info.reply === 'string'
      ) {
        const redacted = redact(info.reply)
        const kept = redactBounded(info.reply, CODING_RESULT_BYTES)
        sqlite
          .prepare(
            'INSERT OR IGNORE INTO coding_run_results (run_id, reply, truncated, created_at) VALUES (?, ?, ?, ?)',
          )
          .run(runId, kept, Buffer.byteLength(redacted) > CODING_RESULT_BYTES ? 1 : 0, now)
        // A workflow step's verdict is read from the COMPLETE eligible reply, here, before any display cut, storage cut or
        // Score annotation, and stored with the run's generation (7.7c §3). Never from the 32 KiB copy above.
        recordRunResult(sqlite, runId, info.reply, now)
      }
      // The CLI's own time to first token beats Score's measurement.
      if (usage?.ttftMs !== undefined) applyCliTtft(sqlite, runId, usage.ttftMs, now)
      if (translation.jobId && !translation.owned)
        sizeHolds(sqlite, { jobId: translation.jobId, agentId, runId })
      // Before the reply is completed: it shows them.
      endProgramTools(sqlite, runId, info.status, now)
      // Stop ends a subagent with no word from it. Nothing of this run is still working.
      const { subagentJobId: jobId } = translation
      const isWell = info.status === 'completed'
      const endedSubagents = endSubagentsOfRun(sqlite, { id: runId, jobId, agentId, isWell }, now)
      // The program said the totals of its session. What `runs` keeps, and limits and speeds are told from, is this run's share.
      const share = usage ? keepCodingTokens(sqlite, runId, usage) : null
      // A session's one count, of no named model, is what `input` and `output` are too; Claude Code has those for the turn.
      const [only] = share?.counts ?? []
      const own = usage?.ofSession && only?.model === null ? only : usage
      const changed = setRun(sqlite, runId, now, {
        status: info.status,
        ended_at: now,
        ...(info.group === 'unconfirmed' ? { terminal_source: 'unconfirmed' } : {}),
        output: info.output == null ? null : redactBounded(info.output, CODING_OUTPUT_BYTES),
        error: info.error == null ? null : redactBounded(info.error, 2048),
        cost_kind: share?.costUsd != null ? info.costKind : 'unknown',
        ...(own ? { input_tokens: own.input, output_tokens: own.output } : {}),
        ...(share ? { cost_usd: share.costUsd } : {}),
      })
      const notice = withPictures(sqlite, runId, info)
      return [
        // After the run's own end, which says why they closed.
        ...closeRunApprovals(sqlite, runId, now),
        ...closeRunQuestions(sqlite, runId, now),
        ...endedSubagents,
        ...(changed ? [runDraft(sqlite, runId)] : []),
        ...completeRunMessage(sqlite, runId, now, {
          output: info.output ?? null,
          handoffs: info.status === 'completed' && info.group !== 'unconfirmed',
          status: info.status,
          error: info.error ?? null,
          ...(info.reply === undefined ? {} : { reply: info.reply }),
          ...(notice === undefined ? {} : { notice }),
        }),
      ]
    },
  }
}

/** What Score says under the reply; with a line about each file of the message that the agent wasn't given. */
function withPictures(
  sqlite: DatabaseSync,
  runId: string,
  { status, notice, reply, output }: TerminalInfo,
): string | undefined {
  // Without a notice, a run that failed gets a sentence of its own there.
  if (notice === undefined && status !== 'completed') return undefined
  const turn = sqlite.prepare('SELECT turn_id FROM message_runs WHERE run_id = ?').get(runId)
  const isAnswer = (reply ?? output ?? '').trim() !== ''
  if (!turn || !isAnswer) return notice
  return (
    [notice, notGiven(turnFiles(sqlite, String(turn['turn_id'])))].filter(Boolean).join('\n\n') ||
    notice
  )
}
