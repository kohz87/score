import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { apiFetch, ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { roomHasLiveShare } from '../../data/shares.ts'
import { isPicture, toRequest } from '../../routes/chat/attachments.ts'
import { parseSendResult, withMessage, withoutMessage } from '../../routes/chat/composer-model.ts'
import type { Snapshot } from '../../routes/chat/composer-types.ts'
import { fetchRewindPlan, postRewind } from '../../routes/chat/rewind.ts'
import { sendFailure } from '../../routes/chat/send-failure.ts'
import { reopenJob } from '../room/reopen-job.ts'
import { changeEdit, editOf, editSent } from './edit-store.ts'

export interface EditPlace {
  queryClient: QueryClient
  /** The chat's newest page, where the correction goes. */
  messagesKey: QueryKey
}

const hasFocus = (id: string) =>
  document.activeElement?.closest<HTMLElement>('[data-edit-of]')?.dataset.editOf === id

/**
 * Sends a correction: first the message and what followed are taken back (PLAN 5.33), then the new one is posted. When every
 * agent can be rewound and nothing is running, Score doesn't ask (owner, 2.0.12); otherwise the question at the message says
 * what can't be done. It goes on when the box, or the chat, is no longer on the screen.
 */
export async function sendEdit(id: string, place: EditPlace): Promise<void> {
  const edit = editOf(id)
  if (!edit || edit.phase !== 'open') return
  if (!edit.text.trim() && !edit.attachments.some(isPicture)) return
  if (edit.rewound || (await rewind(id, place))) await post(id, place)
}

/** The question at the message was answered with yes and the rewind is done. */
export async function sendRewound(id: string, place: EditPlace): Promise<void> {
  changeEdit(id, { ask: null, rewound: true, rewindKey: null })
  await sendEdit(id, place)
}

async function rewind(id: string, { queryClient }: EditPlace): Promise<boolean> {
  const { message, rewindKey } = editOf(id)!
  changeEdit(id, { phase: 'rewinding', ask: null, notice: null })
  try {
    // A live share link keeps showing the old message: the question says so and offers to revoke it.
    let clean = true
    // A rewind already asked for (its answer lost) is repeated with the same key, not planned again: the server returns
    // the stored result, and a plan for a message that is already hidden would fail.
    if (!rewindKey) {
      const plan = await fetchRewindPlan(message.roomId, id)
      clean = !plan.blocked && plan.agents.every((agent) => !agent.cannot)
    }
    if (clean && !(await roomHasLiveShare(queryClient, message.roomId))) {
      const key = rewindKey ?? newId()
      changeEdit(id, { rewindKey: key })
      await postRewind(message.roomId, id, 'edit', false, key)
      changeEdit(id, { rewindKey: null, rewound: true })
      return true
    }
    changeEdit(id, { phase: 'open', ask: 'rewind' })
  } catch (caught) {
    // Only a lost answer is worth repeating as it is (no answer, a server error, a timeout or a rate limit). Any other
    // refusal is final: the question reads the plan again and says what happened.
    const lost =
      !(caught instanceof ApiError) ||
      caught.status >= 500 ||
      caught.status === 408 ||
      caught.status === 429
    changeEdit(id, {
      phase: 'open',
      ...(lost
        ? { notice: { kind: 'error', text: 'Couldn’t send the correction. Try again.' } }
        : { rewindKey: null, ask: 'rewind' }),
    })
  }
  return false
}

async function post(id: string, place: EditPlace): Promise<void> {
  const { queryClient, messagesKey } = place
  const { message, text, attachments, post: earlier } = editOf(id)!
  const payload = {
    text: text.trim(),
    ...(attachments.length ? { attachments: attachments.map(toRequest) } : {}),
    // Said even when empty: an edit without `to` goes to the original's agents, and that one had none.
    to: message.to,
    edits: id,
    ...(message.jobId ? { jobId: message.jobId } : {}),
  }
  const signature = JSON.stringify(payload)
  const attempt = earlier?.signature === signature ? earlier : { signature, key: newId() }
  changeEdit(id, { phase: 'posting', ask: null, notice: null, post: attempt })
  try {
    const result = parseSendResult(
      await apiFetch(`rooms/${encodeURIComponent(message.roomId)}/messages`, {
        method: 'POST',
        headers: { 'Idempotency-Key': attempt.key },
        body: signature,
      }),
    )
    // The new message takes the old one's place at once; the stream hides what followed.
    const page = queryClient.getQueryData<Snapshot>(messagesKey)
    if (page)
      queryClient.setQueryData(messagesKey, {
        ...page,
        data: withMessage(withoutMessage(page.data, id), result.message),
      })
    editSent(
      id,
      result.message.id,
      hasFocus(id),
      result.notices?.length
        ? { kind: 'info', text: result.notices.join(' ') }
        : result.command
          ? { kind: 'result', command: result.command }
          : null,
    )
  } catch (error) {
    const { jobId } = message
    changeEdit(id, {
      phase: 'open',
      away: false,
      notice: sendFailure(error, {
        pickLead: true,
        reopen: jobId ? () => void reopenAndSend(id, jobId, place) : undefined,
      }),
    })
  }
}

async function reopenAndSend(id: string, jobId: string, place: EditPlace): Promise<void> {
  if (editOf(id)?.phase !== 'open') return
  changeEdit(id, { phase: 'posting', notice: null })
  try {
    await reopenJob(place.queryClient, jobId)
  } catch {
    changeEdit(id, {
      phase: 'open',
      away: false,
      notice: { kind: 'error', text: 'Couldn’t reopen this job. Try again.' },
    })
    return
  }
  changeEdit(id, { phase: 'open' })
  await sendEdit(id, place)
}
