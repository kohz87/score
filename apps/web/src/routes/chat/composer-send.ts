import { goalCommand, type Message } from '@score/contract'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { attachmentKey, isPicture, toPart, toRequest, type Attachment } from './attachments.ts'
import {
  loadDraft,
  loadGiven,
  parseSendResult,
  saveDraft,
  withMessage,
  withoutMessage,
  type SlashCommand,
} from './composer-model.ts'
import type {
  GoesAlong,
  LiveDraft,
  Notice,
  Reach,
  Snapshot,
  TopicCommands,
} from './composer-types.ts'
import { localCommandMenu, parseLocalCommand } from './context-meter.ts'
import type { MessagePageData } from './queries.ts'
import { sendFailure } from './send-failure.ts'

type LocalCommand = NonNullable<ReturnType<typeof parseLocalCommand>>

/** `force`: once more after the job was opened again. `words`: these, and not what is being written. */
export type Send = (force?: boolean, words?: string) => Promise<void>
/** The message of the last press. The same one once more keeps its key and what went along with it. */
export type SentOnce = { signature: string; key: string; along: GoesAlong | null }

export type ComposerSendInput = {
  goesAlong?: () => GoesAlong | null
  reach?: (text: string) => Reach
  roomId: string
  roomMode: boolean
  draftScope?: string
  jobId: string | null
  hold?: string
  orchestrate?: (goal: string) => void
  topicCommands?: TopicCommands
  references: readonly { jobId: string }[]
  resolveJob?: () => Promise<string>
  onSent?: (message: Message) => void
  onClosedJob?: (jobId: string) => Promise<void>
  text: string
  pending: boolean
  uploading: number
  attachments: Attachment[]
  to: string[]
  /** The one agent a bare command acts on (see Composer): the To chip, else the agent the footer names; null when it isn't one. */
  addressee: string | null
  /** Whether that agent is a coding agent: only its chat handles `/status`. */
  codingAgent: boolean
  planFirst: boolean
  setText: Dispatch<SetStateAction<string>>
  setCaret: Dispatch<SetStateAction<number>>
  setAttachments: Dispatch<SetStateAction<Attachment[]>>
  setPending: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<Notice | null>>
  sendKey: { current: SentOnce | null }
  roomMessagesKey: QueryKey
  queryClient: QueryClient
  commands: SlashCommand[] | undefined
  runLocalCommand: (command: LocalCommand) => Promise<void>
  saveSentToKnowledge: (sent: Attachment[]) => Promise<void>
  latestSend: { current: Send }
  mounted: { current: boolean }
  live: { current: LiveDraft }
  /** From `useOnItsWay`. */
  onItsWay: { current: string | null }
  textarea: { current: HTMLTextAreaElement | null }
}

/** The text on its way, for as long as the box still begins with it: what follows it was typed since. */
export function useOnItsWay(text: string) {
  const onItsWay = useRef<string | null>(null)
  useEffect(() => {
    if (onItsWay.current !== null && !text.startsWith(onItsWay.current)) onItsWay.current = null
  }, [text])
  return onItsWay
}

export function useComposerSend({
  roomId,
  roomMode,
  draftScope,
  jobId,
  hold,
  orchestrate,
  topicCommands,
  goesAlong,
  reach,
  addressee,
  codingAgent,
  references,
  resolveJob,
  onSent,
  onClosedJob,
  text,
  pending,
  uploading,
  attachments,
  to,
  planFirst,
  setText,
  setCaret,
  setAttachments,
  setPending,
  setNotice,
  sendKey,
  roomMessagesKey,
  queryClient,
  commands,
  runLocalCommand,
  saveSentToKnowledge,
  latestSend,
  mounted,
  live,
  onItsWay,
  textarea,
}: ComposerSendInput) {
  return async function send(force = false, words?: string) {
    const written = (words ?? text).trim()
    const reached = reach?.(written)
    const other = reached?.elsewhere ?? null
    const body = (reached?.text ?? written).trim()
    // Reopen resends through the closure captured before the failed send; only that retry may bypass its stale
    // `pending` flag (the request it belonged to has already failed).
    // A picture says enough by itself. Its words sent from elsewhere (`words`) take no attachments along.
    const pictures = words === undefined && attachments.some(isPicture)
    if ((!body && !pictures) || hold || (pending && !force) || uploading) return
    if (!other && topicCommands?.holdBack?.(body)) return
    // Now, before anything is waited for: the person may look at another file meanwhile.
    const along = force ? (sendKey.current?.along ?? null) : (goesAlong?.() ?? null)
    if (other && (other.roomId === null || body.startsWith('/'))) {
      setNotice({
        kind: 'error',
        text:
          other.roomId === null
            ? `Couldn’t find your chat with ${other.name}. Open it from Chats.`
            : `Commands work in your own chat with ${other.name}.`,
      })
      return
    }
    const into = other?.roomId ?? roomId
    const orchestration = orchestrate ? /^\/orchestrate(?:\s+([\s\S]*))?$/i.exec(body) : null
    if (orchestrate && orchestration) {
      setText('')
      setCaret(0)
      orchestrate((orchestration[1] ?? '').trim())
      return
    }
    const local = parseLocalCommand(body, codingAgent)
    // Decision 182: where the chat handles `/model` (the bold shell), it sets this chat's model, never the agent's own.
    const chatModel = local?.kind === 'model' && topicCommands?.typedOnly?.includes('model')
    if (local && !chatModel) return runLocalCommand(local)
    // `@agent /effort <level>` (decision 178) and `@agent /model <name>` (182) name the agent in front of the command; it is
    // never posted as a message.
    const addressed = topicCommands
      ? /^@([\w-]+)\s+\/(effort|model)(?:\s+([\s\S]*))?$/i.exec(body)
      : null
    const typed = topicCommands && !addressed ? /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(body) : null
    if ((addressed || typed) && topicCommands) {
      const word = addressed ? addressed[2]!.toLowerCase() : typed![1]!.toLowerCase()
      const args = (addressed ? addressed[3] : typed![2]) ?? ''
      // A bare command acts on the addressee (see Composer): the one To chip, else the agent the footer names.
      const target = addressed ? addressed[1] : (addressee ?? undefined)
      if (
        addressed ||
        topicCommands.items.some((item) => item.name === word) ||
        topicCommands.typedOnly?.includes(word)
      ) {
        setNotice(null)
        setPending(true)
        try {
          await topicCommands.run(word, args.trim(), target)
          setText('')
          setCaret(0)
        } catch (error) {
          setNotice({
            kind: 'error',
            text: error instanceof Error ? error.message : 'That command failed. Try again.',
          })
        } finally {
          setPending(false)
        }
        return
      }
      const known =
        commands?.some((item) => item.name === word) ||
        localCommandMenu(codingAgent).some((item) => item.name === word) ||
        (orchestrate && word === 'orchestrate') ||
        // The server says where a goal can't be, whatever chat this is.
        goalCommand(body) !== null
      // Only once the server's list is here: before that an unknown word may just be one it has not told us about.
      if (!known && commands && !topicCommands.effortOnly) {
        setNotice({
          kind: 'error',
          text: `I don’t know /${word}. Type / to see the commands.`,
        })
        return
      }
    }
    const sent = words === undefined ? attachments : []
    let sentJobId = other ? null : jobId
    if (resolveJob) {
      setPending(true)
      setNotice(null)
      try {
        sentJobId = await resolveJob()
      } catch {
        setPending(false)
        setNotice({ kind: 'error', text: 'Couldn’t start the chat. Try again.' })
        return
      }
    }
    const given = words ?? loadGiven(draftScope ?? roomId)
    const payload = {
      text: body,
      ...(given ? { given } : {}),
      ...(sent.length ? { attachments: sent.map(toRequest) } : {}),
      ...(to.length ? { to } : {}),
      ...(planFirst ? { planFirst: true } : {}),
      ...(sentJobId ? { jobId: sentJobId } : {}),
      ...(references.length
        ? { refs: references.map((reference) => ({ jobId: reference.jobId })) }
        : {}),
      ...(along ? { code: along.request } : {}),
      ...(reach ? { home: true } : {}),
    }
    // A retry of the same payload reuses its key, so a lost response cannot post twice.
    const signature = JSON.stringify([into, payload])
    if (sendKey.current?.signature !== signature)
      sendKey.current = { signature, key: newId(), along }
    const key = sendKey.current.key
    const temporary = `pending-${key}`
    const queryKey = roomMessagesKey
    const update = (change: (data: MessagePageData) => MessagePageData) => {
      // It stands in the other chat, not in this one.
      if (other) return
      const snapshot = queryClient.getQueryData<Snapshot>(queryKey)
      if (snapshot) queryClient.setQueryData(queryKey, { ...snapshot, data: change(snapshot.data) })
    }
    setPending(true)
    setNotice(null)
    if (words === undefined) onItsWay.current = text
    update((data) =>
      withMessage(data, {
        id: temporary,
        roomId,
        author: { kind: 'you' },
        to,
        ...(sentJobId ? { jobId: sentJobId } : {}),
        parts: [{ kind: 'text', text: body }, ...(along ? [along.part] : []), ...sent.map(toPart)],
        createdAt: new Date().toISOString(),
        streaming: false,
        refs: [],
      }),
    )
    try {
      const result = parseSendResult(
        await apiFetch(`rooms/${encodeURIComponent(into)}/messages`, {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body: JSON.stringify(payload),
        }),
      )
      update((data) => withMessage(data, result.message, temporary))
      sendKey.current = null
      void saveSentToKnowledge(sent)
      onSent?.(result.message)
      if (!mounted.current && words === undefined) {
        // The composer moved to another conversation mid-send: only drop the stored draft if it is still what we sent.
        if (loadDraft(draftScope ?? roomId).trim() === written) saveDraft(draftScope ?? roomId, '')
        return
      }
      // Keep whatever was typed or attached while the request was in flight.
      if (words === undefined && live.current.text.trim() === written) {
        setText('')
        setCaret(0)
      } else if (onItsWay.current !== null) {
        // Typed on after the message left: that is the next message, without the words that are sent.
        const next = live.current.text.slice(onItsWay.current.length).trimStart()
        setText(next)
        setCaret(next.length)
      }
      setAttachments((current) =>
        current.filter((item) => !sent.some((done) => attachmentKey(done) === attachmentKey(item))),
      )
      setNotice(
        result.notices?.length
          ? { kind: 'info', text: result.notices.join(' ') }
          : { kind: 'result', command: result.command },
      )
    } catch (error) {
      update((data) => withoutMessage(data, temporary))
      const closedJob = sentJobId
      setNotice(
        sendFailure(error, {
          pickLead: roomMode,
          reopen:
            closedJob && onClosedJob
              ? () => {
                  void (async () => {
                    setPending(true)
                    setNotice(null)
                    try {
                      await onClosedJob(closedJob)
                    } catch {
                      setNotice({
                        kind: 'error',
                        text: 'Couldn’t reopen this job. Try again.',
                      })
                      setPending(false)
                      return
                    }
                    setPending(false)
                    await latestSend.current(true, words)
                  })()
                }
              : undefined,
        }),
      )
    } finally {
      onItsWay.current = null
      if (mounted.current) {
        setPending(false)
        if (words === undefined) textarea.current?.focus()
      }
    }
  }
}
