import type { SearxngTest, WebSearchServices } from '@score/contract'
import { useId, useState, type FormEvent } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { crossesNetworkOpen } from './crosses-network.ts'
import { useSearxng } from './web-search-queries.ts'

const SAID: Record<Exclude<SearxngTest['result'], 'json_off'>, string> = {
  works: 'It works.',
  no_answer: 'No answer. Check the address, and that SearXNG is running.',
  not_searxng: 'Something answered, but it isn’t SearXNG. Use the address of its start page.',
  moved:
    'This address points somewhere else, and Score doesn’t follow. Use the address where it ends.',
  sign_in: 'It asks for a sign-in, and Score has none for it.',
  busy: 'It is limiting searches. Its limiter has to let this computer through.',
  trouble: 'SearXNG answered with an error of its own. Its log says more.',
}
/** As SearXNG's settings.yml has it. */
const JSON_ON = 'search:\n  formats:\n    - html\n    - json'

/** What SearXNG needs: the address of the person's own server. `onReady`: a search there worked. */
export function SearxngPanel({
  searxng: { address, local },
  onReady,
}: {
  searxng: WebSearchServices['searxng']
  onReady: () => void
}) {
  const [typed, setTyped] = useState({ address: address ?? '', local: address === null || local })
  const { save, remove, test } = useSearxng()
  const id = useId()
  const busy = save.isPending || remove.isPending || test.isPending
  const same = typed.address === address && typed.local === local
  const problem = save.error ?? remove.error ?? test.error

  const change = (part: Partial<typeof typed>) => {
    setTyped((now) => ({ ...now, ...part }))
    save.reset()
    remove.reset()
    test.reset()
  }
  const ask = () =>
    test.mutate(undefined, { onSuccess: (result) => result === 'works' && onReady() })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    remove.reset()
    if (same) return ask()
    save.mutate(typed, {
      onSuccess({ services }) {
        // As it is stored: without a slash at the end, say.
        setTyped({ address: services.searxng.address ?? '', local: services.searxng.local })
        ask()
      },
    })
  }
  return (
    <form
      className="bold-endpoint-form bold-search-service"
      aria-label="Your SearXNG"
      onSubmit={submit}
    >
      <label className="bold-search-address">
        <span className="lab">Address of your SearXNG</span>
        <input
          className="field mono"
          type="url"
          required
          maxLength={500}
          autoComplete="off"
          spellCheck={false}
          placeholder="http://localhost:8888"
          aria-describedby={id}
          value={typed.address}
          onChange={(event) => change({ address: event.target.value })}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={typed.local}
          onChange={(event) => change({ local: event.target.checked })}
        />
        It runs on this computer or in my own network
      </label>
      {typed.local && crossesNetworkOpen(typed.address) && (
        <p role="note">The search words then cross the network unprotected.</p>
      )}
      <div id={id} className="bold-search-said">
        {test.isPending && <p role="status">Searching there for “weather”…</p>}
        {problem && <p role="alert">{settingProblem(problem, 'This is gone.').text}</p>}
        {test.data === 'json_off' ? (
          <div role="alert">
            <p>
              SearXNG answered, but JSON isn’t switched on there. Its settings.yml has to say this;
              then start it again:
            </p>
            <pre className="mono">{JSON_ON}</pre>
          </div>
        ) : (
          test.data && <p role={test.data === 'works' ? 'status' : 'alert'}>{SAID[test.data]}</p>
        )}
      </div>
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={busy || typed.address === ''}>
          {same ? 'Test' : 'Save and test'}
        </button>
        {address !== null && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              save.reset()
              test.reset()
              remove.mutate(undefined, {
                onSuccess: () => setTyped({ address: '', local: true }),
              })
            }}
          >
            Remove address
          </button>
        )}
      </div>
    </form>
  )
}
