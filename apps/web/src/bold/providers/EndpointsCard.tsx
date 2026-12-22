import type { AgentSummary, ModelProvider } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { focusSoon, RemoveConfirm } from '../RemoveConfirm.tsx'
import { EndpointForm } from './EndpointForm.tsx'
import { KeyPanel } from './KeyPanel.tsx'
import { providerProblem } from './provider-errors.ts'
import { providersQuery, useModelProviders, useRemoveProvider } from './provider-queries.ts'
import { joinNames, keyState, KIND_LABELS } from './providers-model.ts'

type Open = { id: string; what: 'key' | 'remove' }

/** Settings › Connections, "API endpoints" (prototype setup.js): where Score's own agents get their models. */
export function EndpointsCard({ agents }: { agents: AgentSummary[] }) {
  const client = useQueryClient()
  const providers = useModelProviders()
  const remove = useRemoveProvider()
  const [open, setOpen] = useState<Open | null>(null)
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState('')
  const said = useRef<HTMLParagraphElement>(null)
  // What was done takes the focus, because the panel that had it is gone. An effect, not a timer: the answer of a request
  // is not drawn before a timer of 0 ms fires.
  const [done, setDone] = useState(0)
  useEffect(() => {
    if (done > 0) said.current?.focus()
  }, [done])
  const names = new Map(agents.map((agent) => [agent.id, agent.name]))
  const named = (ids: readonly string[]) => joinNames(ids.map((id) => names.get(id) ?? id))
  const reload = () => client.invalidateQueries({ queryKey: providersQuery.queryKey })

  const inUse = (ids: readonly string[]) =>
    `${named(ids)} ${ids.length === 1 ? 'uses' : 'use'} this endpoint. Pick another model there first.`
  function removeError(error: unknown): Error | null {
    if (!error) return null
    const ids = error instanceof ApiError && error.code === 'provider_in_use' ? error.details : null
    const text =
      Array.isArray(ids) && ids.length > 0
        ? inUse(ids.map(String))
        : providerProblem(error, 'remove').text
    return new ApiError(409, 'shown', text)
  }
  function finish(text: string) {
    setOpen(null)
    setNotice(text)
    setDone((count) => count + 1)
  }
  function toggle(next: Open) {
    remove.reset()
    setNotice('')
    setAdding(false)
    setOpen(open?.id === next.id && open.what === next.what ? null : next)
  }

  const row = (item: ModelProvider) => {
    const key = keyState(item)
    const at = open?.id === item.id ? open.what : null
    return (
      <div key={item.id} className="bold-endpoint-row" data-endpoint={item.id}>
        <b className="bold-endpoint-name">{item.label}</b>
        <span className="mono muted bold-endpoint-url" title={item.baseUrl}>
          {item.baseUrl}
        </span>
        <span className="bold-endpoint-facts">
          <span className="bold-endpoint-kind">{KIND_LABELS[item.kind]}</span>
          <span className="small" data-key-tone={key.tone}>
            {key.text}
          </span>
        </span>
        <span className="bold-endpoint-actions">
          {key.action && (
            <button
              type="button"
              className="btn sm"
              id={`endpoint-key-${item.id}`}
              aria-expanded={at === 'key'}
              aria-label={`${key.action} for ${item.label}`}
              onClick={() => toggle({ id: item.id, what: 'key' })}
            >
              {key.action}
            </button>
          )}
          <button
            type="button"
            className="btn sm ghost"
            id={`endpoint-remove-${item.id}`}
            aria-expanded={at === 'remove'}
            aria-label={`Remove ${item.label}`}
            onClick={() => toggle({ id: item.id, what: 'remove' })}
          >
            Remove
          </button>
        </span>
        {at === 'key' && (
          <KeyPanel
            provider={item}
            onClose={() => {
              setOpen(null)
              focusSoon(`endpoint-key-${item.id}`)
            }}
            onDone={(what) => {
              void reload()
              finish(`Key ${what} for ${item.label}.`)
            }}
          />
        )}
        {at === 'remove' && (
          <RemoveConfirm
            what={item.label}
            text={
              item.inUseBy.length > 0
                ? inUse(item.inUseBy)
                : `Removes ${item.label} and its stored key from Score.`
            }
            pending={remove.isPending}
            error={removeError(remove.error)}
            onCancel={() => {
              setOpen(null)
              focusSoon(`endpoint-remove-${item.id}`)
            }}
            onRemove={() =>
              remove.mutate(item.id, { onSuccess: () => finish(`Removed ${item.label}.`) })
            }
          />
        )}
      </div>
    )
  }

  return (
    <section className="card" aria-labelledby="bold-endpoints-title" id="api-endpoints">
      <div className="row wrap">
        <h3 id="bold-endpoints-title">API endpoints</h3>
        <span className="small muted">Where Score’s own agents get their models</span>
      </div>
      {providers.isPending && <p role="status">Loading endpoints…</p>}
      {providers.isError && (
        <p role="alert">Couldn’t load the endpoints. Check that the Score server is running.</p>
      )}
      {providers.data?.length === 0 && !adding && (
        <p className="muted">None yet. Add one to make an agent on Score’s own engine.</p>
      )}
      {(providers.data?.length ?? 0) > 0 && (
        <div className="bold-endpoint-list">{providers.data!.map(row)}</div>
      )}
      {notice && (
        <p role="status" ref={said} tabIndex={-1}>
          {notice}
        </p>
      )}
      {adding ? (
        <EndpointForm
          onAdded={(provider) => {
            client.setQueryData(
              providersQuery.queryKey,
              (now: ModelProvider[] | undefined) =>
                now && [...now.filter((item) => item.id !== provider.id), provider],
            )
            setAdding(false)
            setNotice(`Added ${provider.label}. Now its key.`)
            setOpen(keyState(provider).action ? { id: provider.id, what: 'key' } : null)
          }}
          onClose={() => {
            setAdding(false)
            focusSoon('bold-endpoint-add')
          }}
        />
      ) : (
        <button
          type="button"
          className="btn bold-endpoint-add"
          id="bold-endpoint-add"
          onClick={() => {
            setOpen(null)
            setNotice('')
            setAdding(true)
          }}
        >
          Add endpoint
        </button>
      )}
    </section>
  )
}
