import type { WebSearchSetting } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { settingProblem } from '../setting-problem.ts'
import { useChooseWebSearch, useProviderModels, webSearchQuery } from './provider-queries.ts'

const CHEAPEST = ''

function whyOff({ choice, connections }: WebSearchSetting): string {
  if (choice.use === 'off') return 'Score’s own agents can’t search the web.'
  if (choice.use === 'on')
    return 'Off: the connection chosen for it is gone or has no usable key. Choose another.'
  return connections.length === 0
    ? 'Off: it needs a connection to Anthropic or OpenAI with a key.'
    : 'Off: several of your connections can search. Choose one.'
}

/** Settings › Connections, "Web search": who searches for Score's own agents, and what it costs, before the first search. */
export function WebSearchCard() {
  const setting = useQuery(webSearchQuery)
  const choose = useChooseWebSearch()
  const now = setting.data?.now ?? null
  const models = useProviderModels(now?.id)
  const { choice, connections, model } = setting.data ?? {}
  const named = choice?.use === 'on' ? choice.model : null
  const names = (models.data ?? []).map((item) => item.model)
  return (
    <section className="card bold-prices" aria-labelledby="bold-web-search-title">
      <div className="row wrap">
        <h3 id="bold-web-search-title">Web search</h3>
        <span className="small muted">For Score’s own agents, whatever model they run on</span>
      </div>
      {setting.isPending && <p role="status">Loading web search…</p>}
      {setting.isError && <p role="alert">Couldn’t load the setting for web search.</p>}
      {setting.data && (
        <>
          <div className="bold-endpoint-fields">
            <label>
              <span className="lab">Search through</span>
              <select
                className="field"
                value={now?.id ?? 'off'}
                disabled={choose.isPending}
                onChange={({ target: { value } }) =>
                  choose.mutate(
                    value === 'off'
                      ? { use: 'off' }
                      : { use: 'on', providerId: value, model: null },
                  )
                }
              >
                <option value="off">Off</option>
                {connections!.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {now && (
              <label>
                <span className="lab">Model that searches</span>
                <select
                  className="field"
                  value={named ?? CHEAPEST}
                  disabled={choose.isPending}
                  onChange={({ target: { value } }) =>
                    choose.mutate({
                      ...{ use: 'on', providerId: now.id },
                      model: value === CHEAPEST ? null : value,
                    })
                  }
                >
                  <option value={CHEAPEST}>
                    {named === null && model ? `The cheapest: ${model}` : 'The cheapest'}
                  </option>
                  {[...new Set([...(named ? [named] : []), ...names])].map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {now ? (
            <>
              <p>
                {now.cost} One question may take up to three searches. It counts in Reports and
                against spending limits.
              </p>
              {model === null && (
                <p data-key-tone="warn">
                  No price of its models is known, so Score can’t tell the cheapest. Choose a model.
                </p>
              )}
              <p className="small muted">
                The search words go to {now.label} with your key for it. An agent asks before its
                first search in a session, unless approvals are off. Each agent’s page has a switch
                of its own.
              </p>
            </>
          ) : (
            <p>{whyOff(setting.data)}</p>
          )}
        </>
      )}
      {choose.isError && (
        <p role="alert">{settingProblem(choose.error, 'This connection is gone.').text}</p>
      )}
    </section>
  )
}
