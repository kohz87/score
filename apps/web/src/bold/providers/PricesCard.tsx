import { useQuery } from '@tanstack/react-query'
import { PersonPrices } from './PersonPrices.tsx'
import { providerProblem } from './provider-errors.ts'
import { priceStatusQuery, useModelProviders, usePriceActions } from './provider-queries.ts'
import { asksForPrices, heldLine, pricesLine } from './providers-model.ts'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** Settings › Connections, "Prices": what the cost in Reports is counted with. */
export function PricesCard() {
  const status = useQuery(priceStatusQuery)
  const providers = useModelProviders()
  const { daily, check } = usePriceActions()
  const error = check.error ?? daily.error
  const held = status.data ? heldLine(status.data.held) : null
  return (
    <section className="card bold-prices" aria-labelledby="bold-prices-title">
      <div className="row wrap">
        <h3 id="bold-prices-title">Prices</h3>
        <span className="small muted">What the cost in Reports is counted with</span>
      </div>
      {status.isPending && <p role="status">Loading prices…</p>}
      {status.isError && <p role="alert">Couldn’t load the prices.</p>}
      {status.data && (
        <>
          <p>{pricesLine(status.data, day)}</p>
          {held && <p className="small muted">{held}</p>}
          {status.data.lastProblem && (
            <p className="small" data-key-tone="warn">
              Last problem: {status.data.lastProblem}
            </p>
          )}
          <div className="row wrap bold-prices-actions">
            <label className="check">
              <input
                type="checkbox"
                role="switch"
                checked={status.data.updateDaily}
                disabled={daily.isPending}
                onChange={(event) => daily.mutate(event.target.checked)}
              />
              Update prices every day
            </label>
            <button
              type="button"
              className="btn sm"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              {check.isPending ? 'Checking…' : 'Check prices now'}
            </button>
          </div>
          {error && <p role="alert">{providerProblem(error, 'price').text}</p>}
        </>
      )}
      {(providers.data ?? []).filter(asksForPrices).map((provider) => (
        <PersonPrices key={provider.id} provider={provider} />
      ))}
    </section>
  )
}
