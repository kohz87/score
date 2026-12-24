import type { WebSearchServiceId, WebSearchSetting } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { useProviderModels } from './provider-queries.ts'
import { SearxngPanel } from './SearxngPanel.tsx'
import { TavilyPanel } from './TavilyPanel.tsx'
import { useChooseWebSearch, webSearchQuery } from './web-search-queries.ts'

const CHEAPEST = ''
/** In the list a service has a value no connection can have: an ID holds no colon. */
const valueOf = (service: WebSearchServiceId) => `service:${service}`
const SERVICES = ['tavily', 'searxng'] as const

function whyOff({ choice, connections, services }: WebSearchSetting): string {
  switch (choice.use) {
    case 'off':
      return 'Score’s own agents can’t search the web.'
    case 'on':
      return 'Off: the connection chosen for it is gone or has no usable key. Choose another.'
    case 'service':
      return `Off: ${services[choice.service].label} needs ${choice.service === 'tavily' ? 'a key' : 'its address'}.`
    case 'auto':
      return connections.length === 0
        ? 'Off: it needs a connection to Anthropic or OpenAI with a key, or one of the two search services.'
        : 'Off: several of your connections can search. Choose one.'
  }
}

const GOES: Record<WebSearchServiceId, string> = {
  tavily: 'The search words go to Tavily with your key.',
  searxng: 'The search words go to your SearXNG, which asks other search engines for them.',
}

/** What is used now: what it costs, and what leaves this computer, before the first search. */
function InUse({ setting }: { setting: WebSearchSetting }) {
  const { choice, now, model } = setting
  if (!now) return <p>{whyOff(setting)}</p>
  const asks =
    'An agent asks before its first search in a session, unless approvals are off. Each agent’s page has a switch of its own.'
  if (choice.use === 'service')
    return (
      <>
        <p>
          {now.cost}{' '}
          {choice.service === 'tavily' &&
            'Each one counts at that price in Reports and against spending limits, because Tavily doesn’t say which were free.'}
        </p>
        <p className="small muted">
          {GOES[choice.service]} The agent reads the pages it finds by itself: no other model is
          asked. {asks}
        </p>
      </>
    )
  return (
    <>
      <p>
        {now.cost} One question may take up to three searches. It counts in Reports and against
        spending limits.
      </p>
      {model === null && (
        <p data-key-tone="warn">
          No price of its models is known, so Score can’t tell the cheapest. Choose a model.
        </p>
      )}
      <p className="small muted">
        The search words go to {now.label} with your key for it. {asks}
      </p>
    </>
  )
}

/** Settings › Connections, "Web search": who searches for Score's own agents, and what that needs and costs. */
export function WebSearchCard() {
  const setting = useQuery(webSearchQuery)
  const choose = useChooseWebSearch()
  /** A service that was picked and can't be used yet. Until it can, what was chosen before stays. */
  const [picked, setPicked] = useState<WebSearchServiceId | null>(null)
  const { choice, connections, model, now = null, services } = setting.data ?? {}
  const chosen = choice?.use === 'service' ? choice.service : null
  const shown = picked ?? chosen
  const models = useProviderModels(shown === null ? now?.id : undefined)
  const named = choice?.use === 'on' ? choice.model : null
  const names = (models.data ?? []).map((item) => item.model)

  const switchTo = (service: WebSearchServiceId) =>
    choose.mutate({ use: 'service', service }, { onSuccess: () => setPicked(null) })
  function pick(value: string) {
    const service = SERVICES.find((one) => valueOf(one) === value)
    if (!service) {
      setPicked(null)
      return choose.mutate(
        value === 'off' ? { use: 'off' } : { use: 'on', providerId: value, model: null },
      )
    }
    choose.reset()
    setPicked(service)
    const ready =
      service === 'tavily' ? services!.tavily.last4 !== null : services!.searxng.address !== null
    if (ready) switchTo(service)
  }
  return (
    <section className="card bold-prices" aria-labelledby="bold-web-search-title">
      <div className="row wrap">
        <h3 id="bold-web-search-title">Web search</h3>
        <span className="small muted">For Score’s own agents, on any model, local ones too</span>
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
                value={shown ? valueOf(shown) : (now?.id ?? 'off')}
                disabled={choose.isPending}
                onChange={({ target: { value } }) => pick(value)}
              >
                {connections!.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
                {SERVICES.map((service) => (
                  <option key={service} value={valueOf(service)}>
                    {services![service].label}
                  </option>
                ))}
                <option value="off">Off</option>
              </select>
            </label>
            {now && !shown && (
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
          {shown === 'tavily' && (
            <TavilyPanel
              tavily={services!.tavily}
              onReady={() => switchTo('tavily')}
              onClose={() => setPicked(null)}
            />
          )}
          {shown === 'searxng' && (
            <SearxngPanel searxng={services!.searxng} onReady={() => switchTo('searxng')} />
          )}
          {picked && picked !== chosen && !choose.isPending ? (
            <p>
              {services![picked].cost} It isn’t used yet
              {now ? `: until it can search, ${now.label} does.` : ', so web search is off.'}
            </p>
          ) : (
            <InUse setting={setting.data} />
          )}
          <p className="small muted">
            Anthropic and OpenAI search only with an API key: a ChatGPT or Claude plan isn’t enough.
            An agent on a local model can search through any of these.
          </p>
        </>
      )}
      {choose.isError && (
        <p role="alert">{settingProblem(choose.error, 'This connection is gone.').text}</p>
      )}
    </section>
  )
}
