import type { ModelChoice, ModelProvider } from '@score/contract'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { providerProblem } from '../providers/provider-errors.ts'
import { useProviderModels } from '../providers/provider-queries.ts'
import { canAnswer } from '../providers/providers-model.ts'

const CONNECTIONS = '/b/settings/connections'
/** A longer list is searched by typing instead of scrolled through. */
const MOST_IN_A_LIST = 100

/** Said wherever an endpoint is chosen that can't answer yet. */
export function KeyMissing({ provider }: { provider: ModelProvider | undefined }) {
  if (!provider || canAnswer(provider)) return null
  return (
    <p className="small" data-key-tone="warn">
      {provider.label} has no key Score can use.{' '}
      <Link to={CONNECTIONS}>Add one in Settings, Connections</Link>
    </p>
  )
}

/** One of Score's own endpoints and one of its models: from its list, or a typed name when the list can't be read. */
export function ModelPicker({
  providers,
  value,
  onChange,
}: {
  providers: readonly ModelProvider[]
  value: ModelChoice
  onChange: (choice: ModelChoice) => void
}) {
  const id = useId()
  const [typing, setTyping] = useState(false)
  const models = useProviderModels(value.providerId || undefined)
  const items = models.data ?? []
  const provider = providers.find((item) => item.id === value.providerId)
  const listed = items.some((item) => item.model === value.model)
  const asList = !typing && items.length > 0 && items.length <= MOST_IN_A_LIST
  const loading = value.providerId !== '' && models.isPending
  return (
    <div className="bold-provider-model">
      <label htmlFor={`${id}-provider`}>
        <span className="lab">Endpoint</span>
        <select
          id={`${id}-provider`}
          className="field"
          value={value.providerId}
          onChange={(event) => {
            setTyping(false)
            onChange({ providerId: event.target.value, model: '' })
          }}
        >
          {!provider && (
            <option value={value.providerId}>{value.providerId || 'Choose one'}</option>
          )}
          {providers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={`${id}-model`}>
        <span className="lab">Model</span>
        {asList ? (
          <select
            id={`${id}-model`}
            className="field"
            value={value.model}
            onChange={(event) => onChange({ ...value, model: event.target.value })}
          >
            {!listed && <option value={value.model}>{value.model || 'Choose one'}</option>}
            {items.map((item) => (
              <option key={item.model} value={item.model}>
                {item.label}
              </option>
            ))}
          </select>
        ) : (
          <>
            <input
              id={`${id}-model`}
              className="field"
              list={items.length > 0 ? `${id}-list` : undefined}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              placeholder={loading ? 'Reading the list…' : 'The model’s exact name'}
              disabled={value.providerId === ''}
              value={value.model}
              onChange={(event) => onChange({ ...value, model: event.target.value })}
            />
            {items.length > 0 && (
              <datalist id={`${id}-list`}>
                {items.map((item) => (
                  <option key={item.model} value={item.model}>
                    {item.label}
                  </option>
                ))}
              </datalist>
            )}
          </>
        )}
      </label>
      <div className="bold-provider-model-notes">
        {models.isError && (
          <p className="small muted" role="status">
            {providerProblem(models.error, 'models').text} Type the model’s name instead.
          </p>
        )}
        {asList && (
          <button type="button" className="link" onClick={() => setTyping(true)}>
            Type a name that isn’t in the list
          </button>
        )}
        {typing && items.length > 0 && items.length <= MOST_IN_A_LIST && (
          <button type="button" className="link" onClick={() => setTyping(false)}>
            Choose from the list
          </button>
        )}
        <KeyMissing provider={provider} />
      </div>
    </div>
  )
}
