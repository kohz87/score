import { ApiError } from '../../data/api.ts'
import type { Notice } from './composer-types.ts'

// What a message that wasn't taken says, in the message box and in a message being edited.

function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Couldn’t send the message. Try again.'
  const details =
    typeof error.details === 'object' && error.details !== null
      ? (error.details as { error?: unknown; usage?: unknown })
      : {}
  const reason = typeof details.error === 'string' ? details.error : null
  const usage = typeof details.usage === 'string' ? `Usage: ${details.usage}` : null
  if (error.status === 409 && error.code === 'orchestration_owned')
    return 'This room belongs to a running orchestration. Use the run controls above instead.'
  if (error.status === 501)
    return ['That command isn’t available yet.', usage].filter(Boolean).join(' ')
  if (reason || usage) return [reason, usage].filter(Boolean).join(' ')
  return error.message
}

/** `reopen`: opens the message's job again and sends once more; left out where there is none to open. */
export function sendFailure(
  error: unknown,
  { pickLead, reopen }: { pickLead: boolean; reopen: (() => void) | undefined },
): Extract<Notice, { kind: 'error' }> {
  const held =
    error instanceof ApiError && error.code === 'agent_still_stopping'
      ? (error.details as { agentId?: unknown } | undefined)?.agentId
      : undefined
  const noLead = error instanceof ApiError && error.code === 'no_lead'
  const jobClosed =
    error instanceof ApiError &&
    error.status === 409 &&
    Boolean(reopen) &&
    /job is closed/i.test(error.message)
  return {
    kind: 'error',
    text: jobClosed
      ? 'This job is closed. Reopen it to write in it.'
      : noLead
        ? 'No lead yet — use @name, or pick a lead in Settings.'
        : errorText(error),
    ...(typeof held === 'string' ? { heldAgent: held } : {}),
    ...(jobClosed && reopen ? { retry: { label: 'Reopen', run: reopen } } : {}),
    // Only the new shell's room links into it; the classic chat keeps the plain sentence.
    ...(noLead && pickLead ? { action: { label: 'Pick a lead', to: '/b/settings' } } : {}),
  }
}
