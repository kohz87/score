import type { TerminalInfo } from './translate.ts'
import type { StopReason } from './process.ts'
import { TERMINAL_NOTE, type Attempt } from './service-types.ts'
import type { CodingEvent, ResultVerdict } from './types.ts'

/** Why Score stopped a run that wrote more than it takes in, and what helps. */
function tooMuch(reasons: readonly string[], label: string): string | null {
  const what = reasons.includes('record-too-large')
    ? 'one step of it was larger than 16 MB'
    : reasons.includes('run-cap')
      ? 'its steps came to more than 64 MB'
      : null
  if (!what) return null
  return `Score stopped this run: ${what}. Ask ${label} to write long output to a file and to show only a part of it, then try again.`
}

const ONLY_ANSWER = 'only its answer was lost'
/** A turn whose program told of its own proper end and left with exit 0: a record was lost, or there was no final answer. */
export const LOST_ANSWER = new RegExp(
  `^[^:()]{1,60} ended without a result Score can use \\(exit 0, ${ONLY_ANSWER}\\): (.*)$`,
  's',
)
/** The program ran, everything of it is over, and nobody stopped it. */
export const endedByItself = (outcome: Attempt): boolean =>
  outcome.groupGone &&
  outcome.refusal === null &&
  !outcome.stopped &&
  !outcome.spawnError &&
  outcome.complete
/** How a turn ends that Score stopped. */
export const stoppedInfo = (
  reason: StopReason,
  turnMs: number,
  costKind: TerminalInfo['costKind'],
): TerminalInfo => ({
  status: reason === 'shutdown' ? 'interrupted' : reason === 'user' ? 'cancelled' : 'failed',
  error:
    reason === 'shutdown'
      ? TERMINAL_NOTE.interrupted
      : reason === 'timeout'
        ? `Stopped after ${Math.round(turnMs / 60_000)} minutes`
        : reason === 'output_limit'
          ? 'Stopped: the output was too large'
          : null,
  costKind,
})
/** How a turn ends, from what its last launch left behind. */
export function infoOf(from: {
  outcome: Attempt
  result: Extract<CodingEvent, { kind: 'result' }> | undefined
  verdict: ResultVerdict | undefined
  /** What the program said, streamed. */
  text: string
  stderr: string
  label: string
  costKind: TerminalInfo['costKind']
}): TerminalInfo {
  const { outcome, result, verdict, text, stderr, label, costKind } = from
  if (outcome.refusal) return { status: 'failed', error: outcome.refusal, costKind }
  if (outcome.spawnError)
    return {
      status: 'failed',
      error:
        outcome.spawnError === 'python_unavailable'
          ? outcome.stderr
          : `Could not start ${label} (${outcome.spawnError}).`,
      costKind,
    }
  if (!outcome.complete)
    return {
      status: 'failed',
      output: text || null,
      error:
        tooMuch(outcome.reasons, label) ??
        `Score couldn’t keep a complete record of this run, so its answer wasn’t used${
          outcome.reasons.length ? ` (${outcome.reasons.slice(0, 3).join(', ')})` : ''
        }.`,
      costKind,
    }
  if (result && !result.ok)
    return {
      status: 'failed',
      output: text || null,
      error: result.error ?? 'The run failed',
      costKind,
    }
  // The pinned driver's rule (design §6): explicit success with an authoritative reply, a clean exit and nothing
  // stopped it. A zero exit alone, or streamed commentary, never makes a result.
  // `completed` needs proof that every process of the run ended, decided here with the verdict (review #2): without
  // it the reply is only a candidate and never a result or a hand-off.
  if (verdict?.eligible && outcome.exitCode === 0 && outcome.signal === null && !outcome.groupGone)
    return {
      status: 'failed',
      output: verdict.reply,
      reply: null,
      error: 'The agent finished, but Score couldn’t confirm that everything it started has ended.',
      costKind,
    }
  if (verdict?.eligible && outcome.exitCode === 0 && outcome.signal === null)
    return { status: 'completed', output: verdict.reply, reply: verdict.reply, costKind }
  // It may have told of a failure as well: that isn't the answer alone.
  const isOnlyAnswer =
    outcome.exitCode === 0 &&
    outcome.signal === null &&
    outcome.groupGone &&
    result !== undefined &&
    verdict?.reason != null &&
    !verdict.reason.includes('could not rule out')
  return {
    status: 'failed',
    output: text || null,
    error: `${label} ended without a result Score can use${
      outcome.exitCode === null
        ? ''
        : ` (exit ${outcome.exitCode}${isOnlyAnswer ? `, ${ONLY_ANSWER}` : ''})`
    }${verdict?.reason ? `: ${verdict.reason}` : stderr ? `: ${stderr}` : ''}`,
    costKind,
  }
}
