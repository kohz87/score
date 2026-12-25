import {
  ModelNameSchema,
  type ModelProvider,
  type PersonPriceRequest,
  type PutPersonPriceRequest,
} from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { providerProblem } from './provider-errors.ts'
import { personPricesQuery, useSavePersonPrice } from './provider-queries.ts'
import { typedTokens, typedUsd } from './providers-model.ts'

const FIELDS = [
  ['inputUsd', 'Input'],
  ['outputUsd', 'Output'],
  ['cacheReadUsd', 'Cache read'],
  ['cacheWriteUsd', 'Cache write'],
] as const
type Field = (typeof FIELDS)[number][0]
type Draft = { model: string } & Record<Field, string>
const EMPTY: Draft = { model: '', inputUsd: '', outputUsd: '', cacheReadUsd: '', cacheWriteUsd: '' }
const draftOf = (price: PersonPriceRequest): Draft => ({
  model: price.model,
  inputUsd: String(price.inputUsd),
  outputUsd: String(price.outputUsd),
  cacheReadUsd: price.cacheReadUsd === null ? '' : String(price.cacheReadUsd),
  cacheWriteUsd: price.cacheWriteUsd === null ? '' : String(price.cacheWriteUsd),
})

/** The prices a person types for one endpoint's models, in USD per million tokens. */
export function PersonPrices({ provider }: { provider: ModelProvider }) {
  const prices = useQuery(personPricesQuery(provider.id))
  const [editing, setEditing] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const takesPictures = (model: string) => prices.data?.pictures?.includes(model) === true
  const tokensOf = (model: string) =>
    prices.data?.contextTokens?.find((one) => one.model === model)?.tokens ?? null
  const close = (said: string) => {
    setEditing(null)
    setNotice(said)
  }
  return (
    <div className="bold-person-prices" role="group" aria-label={`Prices of ${provider.label}`}>
      <b>{provider.label}</b>
      <span className="small muted">USD per million tokens, as you typed them</span>
      {prices.isError && <p role="alert">Couldn’t load these prices.</p>}
      {prices.data?.items.length === 0 && editing === null && (
        <p className="small muted">
          No prices yet, so what these models cost is “not known” in Reports.
        </p>
      )}
      {(prices.data?.items ?? []).map((price) =>
        editing === price.model ? (
          <PriceForm
            key={price.model}
            provider={provider}
            price={price}
            takesPictures={takesPictures(price.model)}
            contextTokens={tokensOf(price.model)}
            onClose={close}
          />
        ) : (
          <div key={price.model} className="bold-price-row">
            <span className="mono">{price.model}</span>
            <span className="small muted">
              {FIELDS.filter(([field]) => price[field] !== null)
                .map(([field, label]) => `${label} $${price[field]}`)
                .join(' · ')}
              {takesPictures(price.model) && ' · takes pictures'}
              {tokensOf(price.model) !== null &&
                ` · context ${tokensOf(price.model)!.toLocaleString('en-US')} tokens`}
            </span>
            <button
              type="button"
              className="btn sm ghost"
              aria-label={`Change the price of ${price.model}`}
              onClick={() => {
                setNotice('')
                setEditing(price.model)
              }}
            >
              Change
            </button>
          </div>
        ),
      )}
      {notice && <p role="status">{notice}</p>}
      {editing === '' ? (
        <PriceForm provider={provider} onClose={close} />
      ) : (
        prices.data && (
          <button
            type="button"
            className="btn sm bold-endpoint-add"
            onClick={() => {
              setNotice('')
              setEditing('')
            }}
          >
            Add a price
          </button>
        )
      )}
    </div>
  )
}

function PriceForm({
  provider,
  price,
  takesPictures = false,
  contextTokens = null,
  onClose,
}: {
  provider: ModelProvider
  price?: PersonPriceRequest
  takesPictures?: boolean
  contextTokens?: number | null
  onClose: (said: string) => void
}) {
  const [draft, setDraft] = useState(price ? draftOf(price) : EMPTY)
  /** Null: the person said nothing about it here, so nothing about it is sent. */
  const [pictures, setPictures] = useState<boolean | null>(null)
  const [context, setContext] = useState(contextTokens === null ? '' : String(contextTokens))
  const tokens = typedTokens(context)
  const save = useSavePersonPrice(provider.id)
  const typed = Object.fromEntries(FIELDS.map(([field]) => [field, typedUsd(draft[field])]))
  const { inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd } = typed as Record<
    Field,
    number | null | undefined
  >
  const model = draft.model.trim()
  const wrong = Object.values(typed).includes(undefined)
  const body: PutPersonPriceRequest | null =
    ModelNameSchema.safeParse(model).success &&
    typeof inputUsd === 'number' &&
    typeof outputUsd === 'number' &&
    cacheReadUsd !== undefined &&
    cacheWriteUsd !== undefined &&
    tokens !== undefined
      ? {
          ...{ model, inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd },
          ...(pictures === null ? {} : { pictures }),
          ...(tokens === contextTokens ? {} : { contextTokens: tokens }),
        }
      : null
  function submit(event: FormEvent) {
    event.preventDefault()
    if (body) save.mutate(body, { onSuccess: () => onClose(`Saved the price of ${model}.`) })
  }
  return (
    <form className="bold-price-form" aria-label="Price of a model" onSubmit={submit}>
      <label className="bold-price-model">
        <span className="lab">Model</span>
        <input
          className="field mono"
          required
          maxLength={200}
          readOnly={price !== undefined}
          value={draft.model}
          onChange={(event) => setDraft({ ...draft, model: event.target.value })}
        />
      </label>
      {FIELDS.map(([field, label]) => (
        <label key={field}>
          <span className="lab">{label}</span>
          <input
            className="field"
            inputMode="decimal"
            placeholder={field.startsWith('cache') ? 'Not known' : '0.00'}
            value={draft[field]}
            onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
          />
        </label>
      ))}
      <label className="bold-price-model">
        <span className="lab">Context length, in tokens</span>
        <input
          className="field"
          inputMode="numeric"
          placeholder="Not known"
          value={context}
          onChange={(event) => setContext(event.target.value)}
        />
      </label>
      <div className="bold-price-end">
        <p className="small muted">
          Score also goes by the context length to summarise a long chat in time and to limit how
          long an answer may be. It counts only while neither the price list nor the endpoint says
          one.
        </p>
        <label className="check small">
          <input
            type="checkbox"
            checked={pictures ?? takesPictures}
            onChange={(event) => setPictures(event.target.checked)}
          />
          This model takes pictures
        </label>
        {wrong && <p className="small muted">A price is a number from 0 to 100000.</p>}
        {tokens === undefined && (
          <p className="small muted">A context length is a whole number from 1000, like 128000.</p>
        )}
        {save.error && <p role="alert">{providerProblem(save.error, 'price').text}</p>}
        <div className="row wrap">
          <button type="submit" className="btn sm primary" disabled={!body || save.isPending}>
            Save price
          </button>
          <button type="button" className="btn sm ghost" onClick={() => onClose('')}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  )
}
