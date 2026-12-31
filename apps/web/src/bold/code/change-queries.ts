import {
  CodeRunChangesSchema,
  CodeRunFileSchema,
  type CodeRunChanges,
  type CodeRunChangesRequest,
  type Message,
} from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLayoutEffect } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'
import { STEP_CAP, stepVerb } from '../../routes/chat/step-model.ts'

// The files a run changed, under its message, and where a job's file lies (contract section 30, RT.U4-9).

const address = (messageId: string) => `code/messages/${encodeURIComponent(messageId)}/changes`
const keyOf = (messageId: string) => ['code', 'changes', messageId] as const

/**
 * Whether it is worth asking: a chat holds many messages, and most changed nothing. A reply that went on below has one card for all its
 * turn, under its newest part; what changed the files may stand further up, so there it is always asked.
 */
export function mayHaveChanged({ author, streaming, parts, ...reply }: Message): boolean {
  if (author.kind !== 'agent' || streaming || reply.goesOn) return false
  if (reply.beganAbove) return true
  const tools = parts.filter((part) => part.kind === 'tool')
  return (
    parts.some((part) => part.kind === 'file') ||
    // Those past the cap aren't in the message.
    tools.length >= STEP_CAP ||
    tools.some(({ tool }) => /^(?:edit|write)/i.test(stepVerb(tool)) || tool === 'NotebookEdit')
  )
}

export function useChanges(messageId: string) {
  const client = useQueryClient()
  const stream = useStream()
  const query = useQuery({
    queryKey: keyOf(messageId),
    queryFn: async ({ signal }) =>
      CodeRunChangesSchema.parse(await apiFetch(address(messageId), { signal })),
    ...{ retry: false, refetchOnWindowFocus: true },
  })
  const folder = query.data?.folder
  // Gone with the message itself (useCodeEvents).
  useLayoutEffect(() => {
    const anew = () => void client.invalidateQueries({ queryKey: keyOf(messageId) })
    const ends = [
      stream.subscribe((event) => {
        if (event.type === 'code.folder.changed' && event.data.folder === folder) anew()
      }),
      stream.onControl(({ first }) => {
        if (!first) anew()
      }),
    ]
    return () => ends.forEach((end) => end())
  }, [client, folder, messageId, stream])
  return {
    changes: query.data,
    async turn(to: CodeRunChangesRequest['to'], id: string) {
      try {
        const answer = await apiFetch(address(messageId), {
          ...{ method: 'POST', body: JSON.stringify({ to }) },
          headers: { 'Idempotency-Key': id },
        })
        const next = CodeRunChangesSchema.parse(answer)
        // The lines aren't in this answer, and undoing doesn't change them.
        client.setQueryData<CodeRunChanges>(keyOf(messageId), (now) => ({
          ...next,
          files: next.files.map((file) => {
            const known = now?.files.find(({ path }) => path === file.path)
            return known ? { ...file, lines: known.lines, more: known.more } : file
          }),
        }))
      } catch (error) {
        await client.invalidateQueries({ queryKey: keyOf(messageId) })
        throw error
      }
    },
  }
}

/** Only the server knows in which folder a run worked: an agent's own, or the project of the chat. */
export function useRunFile(runId: string | undefined, path: string) {
  return useQuery({
    queryKey: ['code', 'run-file', runId, path],
    queryFn: async ({ signal }) =>
      CodeRunFileSchema.parse(
        await apiFetch(
          `code/runs/${encodeURIComponent(runId!)}/place?path=${encodeURIComponent(path)}`,
          { signal },
        ),
      ),
    ...{ enabled: runId !== undefined, retry: false },
  }).data
}
