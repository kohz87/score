import type { Approval, ApprovalChoice } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { sendAnswer, useAnswers } from '../../routes/chat/approval-answers.ts'
import { shownCalls, type ListPress } from '../../routes/chat/approval-list-model.ts'
import { afterAnswer, moved, queueOf } from './approval-queue.ts'
import { useFollows, useSettled } from './use-settled.ts'

const left = (count: number) =>
  count === 0
    ? 'No more requests wait.'
    : `${count} more ${count === 1 ? 'request waits' : 'requests wait'}.`

/**
 * The turns a chat's (or a screen's) waiting requests take, oldest first: which one is the whole card, whether the list
 * or the step before "Allow all" is open, and the one way an answer is given. Every answer names the request it was
 * pressed on, and counts only once that request has been on screen for a moment.
 */
export function useRequestQueue(waiting: readonly Approval[]) {
  const client = useQueryClient()
  const answers = useAnswers()
  const ids = waiting.map((approval) => approval.id)
  const [stepped, setStepped] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const [asked, setAsked] = useState<readonly string[] | null>(null)
  const queue = queueOf(waiting, stepped)
  // The row under the card stays for the last one too, so the answers don't move away from the pointer.
  const [many, setMany] = useState(false)
  if (!many && waiting.length > 1) setMany(true)
  if (!queue && (stepped !== null || listed || asked || many)) {
    setMany(false)
    setStepped(null)
    setListed(false)
    setAsked(null)
  }

  // What is said when the queue changes under the person's hand. New ones at the end are in the room's own "7 need you".
  const [spoken, say] = useState('')
  const [last, setLast] = useState(ids)
  if (ids.join('\n') !== last.join('\n')) {
    setLast(ids)
    if (moved(last, ids)) say(left(ids.length))
  }

  // Asked for all: only those that were on the page then. One that came since waits for a look of its own.
  const batch = asked ? waiting.filter((approval) => asked.includes(approval.id)) : []
  const confirming = batch.length > 0
  const settled = useSettled(
    queue
      ? [confirming ? 'all' : queue.current.id, ...(listed ? queue.others.map(({ id }) => id) : [])]
      : [],
  )

  const follows = useFollows(confirming ? 'all' : queue?.current.id)

  const send = (approval: Approval, choice: ApprovalChoice, list?: ListPress) => {
    const wasCard = queue?.current.id === approval.id
    if (wasCard) setStepped(afterAnswer(waiting, approval.id))
    void sendAnswer(client, approval.id, approval, choice, list).then((sent) => {
      // It didn't arrive: the card comes back with the reason, also when the person had stepped on.
      if (!sent && wasCard) setStepped(approval.id)
    })
  }

  return {
    queue,
    spoken,
    many,
    follows,
    listed,
    setListed,
    batch,
    confirming,
    ask: (event: { detail: number }) => settled(event) && setAsked(ids),
    back: () => setAsked(null),
    allowBatch: (event: { detail: number }) => {
      if (!settled(event)) return
      setAsked(null)
      for (const approval of batch) send(approval, 'once', shownCalls(approval))
    },
    answer: (
      approval: Approval,
      choice: ApprovalChoice,
      event?: { detail: number },
      list?: ListPress,
    ) => {
      if (settled(event)) send(approval, choice, list)
    },
    step: (id: string) => {
      setAsked(null)
      setStepped(id)
      say(`Request ${ids.indexOf(id) + 1} of ${ids.length}`)
    },
    errorOf: (id: string) => {
      const known = answers.get(id)
      return known?.state === 'failed' ? known.reason : null
    },
  }
}

export type RequestQueue = ReturnType<typeof useRequestQueue>
