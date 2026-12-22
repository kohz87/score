import type { ModelPricing, ModelProvider, ModelProviderKind } from '@score/contract'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { newId } from '../../data/ids.ts'
import { providerProblem } from './provider-errors.ts'
import { useAddProvider } from './provider-queries.ts'
import {
  endpointRequest,
  hasListPrices,
  idFromName,
  KIND_LABELS,
  PRESETS,
  PRICING_LABELS,
  pricingChoices,
  type EndpointDraft,
} from './providers-model.ts'

const EMPTY: EndpointDraft = {
  name: '',
  baseUrl: '',
  kind: 'openai-compatible',
  local: false,
  pricing: 'person',
}
const KINDS = Object.entries(KIND_LABELS) as [ModelProviderKind, string][]

/** A new endpoint: name, address, kind and prices. Its key comes after, in the key panel. */
export function EndpointForm({
  onAdded,
  onClose,
}: {
  onAdded: (provider: ModelProvider) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(EMPTY)
  const add = useAddProvider()
  // One key per draft: pressing Add again after a lost answer finds the endpoint that was made.
  const sent = useRef<{ body: string; key: string } | null>(null)
  const name = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => name.current?.focus(), [])

  const change = (part: Partial<EndpointDraft>) =>
    setDraft((now) => {
      const next = { ...now, ...part }
      const choices = pricingChoices(next)
      const listNow = hasListPrices(next.kind, next.baseUrl)
      // Known list prices are the better answer, unless the person chose otherwise.
      if (part.pricing === undefined && listNow && !hasListPrices(now.kind, now.baseUrl))
        next.pricing = 'list'
      if (!choices.includes(next.pricing)) next.pricing = 'person'
      return next
    })
  const madeId = idFromName(draft.name.trim())
  const body = endpointRequest(draft)
  const problem = add.error ? providerProblem(add.error, 'add') : null
  const problemAt = (field: string) =>
    problem?.field === field ? <p role="alert">{problem.text}</p> : null

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!body || add.isPending) return
    const text = JSON.stringify(body)
    if (sent.current?.body !== text) sent.current = { body: text, key: newId() }
    add.mutate({ body, key: sent.current.key }, { onSuccess: onAdded })
  }

  return (
    <form className="bold-endpoint-form" aria-label="Add an API endpoint" onSubmit={submit}>
      <div className="bold-endpoint-presets" role="group" aria-label="Fill in a known one">
        {PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            className="btn sm ghost"
            onClick={() => change({ ...preset, local: false })}
          >
            {preset.name}
          </button>
        ))}
      </div>
      <div className="bold-endpoint-fields">
        <label>
          <span className="lab">Name</span>
          <input
            ref={name}
            className="field"
            required
            maxLength={80}
            aria-describedby={`${id}-made`}
            value={draft.name}
            onChange={(event) => change({ name: event.target.value })}
          />
        </label>
        <label>
          <span className="lab">Kind</span>
          <select
            className="field"
            value={draft.kind}
            onChange={(event) => change({ kind: event.target.value as ModelProviderKind })}
          >
            {KINDS.map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className="small muted bold-endpoint-wide" id={`${id}-made`}>
          {draft.name.trim() === '' ? (
            'Its ID is made from the name.'
          ) : madeId ? (
            <>
              ID: <code>{madeId}</code>
            </>
          ) : (
            'The name needs a letter from a to z or a digit, to make its ID from.'
          )}
        </p>
        {problemAt('name')}
        <label className="bold-endpoint-wide">
          <span className="lab">Address</span>
          <input
            className="field mono"
            type="url"
            required
            maxLength={500}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://…/v1"
            value={draft.baseUrl}
            onChange={(event) => change({ baseUrl: event.target.value })}
          />
        </label>
        {problemAt('address')}
        <label className="check bold-endpoint-wide">
          <input
            type="checkbox"
            checked={draft.local}
            onChange={(event) => change({ local: event.target.checked })}
          />
          It runs on this computer or in my own network
        </label>
        {draft.local && (
          <p className="bold-endpoint-wide" role="note">
            The key and the chat then cross the network unprotected.
          </p>
        )}
        <label className="bold-endpoint-wide">
          <span className="lab">What it costs</span>
          <select
            className="field"
            value={draft.pricing}
            onChange={(event) => change({ pricing: event.target.value as ModelPricing })}
          >
            {pricingChoices(draft).map((pricing) => (
              <option key={pricing} value={pricing}>
                {PRICING_LABELS[pricing]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {problemAt('form')}
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={!body || add.isPending}>
          {add.isPending ? 'Adding…' : 'Add endpoint'}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <span className="small muted">Its key comes next.</span>
      </div>
    </form>
  )
}
