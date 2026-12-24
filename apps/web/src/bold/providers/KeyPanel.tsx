import type { ModelProvider } from '@score/contract'
import { KeyForm } from './KeyForm.tsx'
import { deleteKey, putKey } from './provider-queries.ts'
import { keyState } from './providers-model.ts'

/** The key of one endpoint. */
export function KeyPanel({
  provider,
  ...then
}: {
  provider: ModelProvider
  onDone: (what: 'saved' | 'removed') => void
  onClose: () => void
}) {
  const { id, label } = provider
  return (
    <KeyForm
      {...then}
      target={{
        label,
        stored: keyState(provider).action === 'Change key',
        save: (body) => putKey(id, body),
        remove: (password) => deleteKey(id, password),
      }}
    />
  )
}
