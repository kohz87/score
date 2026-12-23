import {
  AgentOperationSchema,
  AgentPreviewSchema,
  type AgentCreateInput,
  type AgentOperation,
  type AgentPreview,
} from '@score/contract'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useProfileOperation } from './ProfileOperation.tsx'

/**
 * A new Hermes agent (contract § Team): the preview with its hash, the ticks it asks for and the durable operation. The
 * preview and the ticks belong to exactly the input they were made for: with any other they are gone.
 */
export function useAgentCreateDraft(input: AgentCreateInput) {
  const mark = JSON.stringify(input)
  const [seen, setSeen] = useState<{ mark: string; preview: AgentPreview } | null>(null)
  const [ticks, setTicks] = useState({ inherits: false, reuse: false })
  const [accepted, setAccepted] = useState<AgentOperation | null>(null)
  const status = useProfileOperation(accepted?.id ?? null)
  const preview = seen?.mark === mark ? seen.preview : null

  const review = useMutation({
    mutationFn: async (asked: { mark: string; input: AgentCreateInput }) =>
      AgentPreviewSchema.parse(
        await apiFetch('agents/preview', {
          method: 'POST',
          body: JSON.stringify({ kind: 'create', ...asked.input }),
        }),
      ),
    onSuccess: (answer, asked) => {
      setTicks({ inherits: false, reuse: false })
      setSeen({ mark: asked.mark, preview: answer })
    },
  })
  const create = useMutation({
    mutationFn: async (asked: { mark: string; input: AgentCreateInput; preview: AgentPreview }) =>
      AgentOperationSchema.parse(
        await apiFetch('agents', {
          method: 'POST',
          headers: { 'Idempotency-Key': newId() },
          body: JSON.stringify({
            ...asked.input,
            previewHash: asked.preview.hash,
            confirmInheritance: ticks.inherits,
            ...(asked.preview.reusesName ? { confirmReuse: ticks.reuse } : {}),
          }),
        }),
      ),
    onSuccess: setAccepted,
    onError: () => setSeen(null),
  })
  const failed = [create, review].find(
    ({ error, variables }) => error !== null && variables?.mark === mark,
  )

  return {
    preview,
    ticks,
    setTicks,
    operation: status.data ?? accepted,
    status,
    /** The look it was sent with: the agent has it, whatever is free by now. */
    sentStyle: create.variables?.input.style ?? input.style,
    looking: review.isPending,
    creating: create.isPending,
    error: failed?.error ?? null,
    review: () => {
      create.reset()
      review.mutate({ mark, input })
    },
    create: () => {
      if (preview) create.mutate({ mark, input, preview })
    },
  }
}
