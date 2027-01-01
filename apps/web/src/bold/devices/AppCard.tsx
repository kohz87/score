import type { AppUpdates } from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { settingProblem } from '../setting-problem.ts'
import { SettingRow, SettingSwitch } from '../SettingRow.tsx'
import { appUpdatesQuery, checkForApp, putAppUpdates } from './devices-queries.ts'

const moment = (iso: string) =>
  new Date(iso).toLocaleString([], {
    ...{ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  })

/** What the last look found, or why there was none: one short line and what it means. */
function found({ on, setUp, checkedAt, ready, held, lastProblem }: AppUpdates): [string, string] {
  if (!setUp)
    return [
      'Not set up yet',
      'This Score has no key to check an app with, so it never asks GitHub. Until then you put a new app into Score’s folder yourself.',
    ]
  const answered = checkedAt ? ` GitHub last answered ${moment(checkedAt)}.` : ''
  const [name, hint] = held
    ? [`Version ${held.version} needs a newer Score`, 'Update Score, then your phones are told of it.']
    : ready
      ? [
          `Version ${ready.version} is ready for your phones`,
          'The app on a phone says so when it is older. A trial app isn’t told: it has another signature.',
        ]
      : lastProblem
        ? ['The last look brought no app', '']
        : checkedAt
          ? ['No new app on GitHub', 'Your phones are told when there is one.']
          : ['Not looked yet', on ? 'Score looks a few minutes after it starts.' : 'Score looks only when you press the button.'] // prettier-ignore
  return [name, (lastProblem ?? hint) + answered]
}

/** New versions of the app from GitHub (decision 282). Whatever happens is said in the same two lines, so nothing moves. */
export function AppCard() {
  const client = useQueryClient()
  const updates = useQuery(appUpdatesQuery)
  const put = useMutation({ mutationFn: (on: boolean) => putAppUpdates(client, on) })
  const check = useMutation({ mutationFn: () => checkForApp(client) })
  if (updates.isPending) return null
  if (!updates.data) return <p role="status">Couldn’t load what is known of new app versions.</p>
  const error = check.error ?? put.error
  const [name, hint] = found(updates.data)
  return (
    <section className="card setrows bold-devices-app" aria-labelledby="devices-app">
      <h3 id="devices-app">New versions of the app</h3>
      <SettingSwitch
        name="Look for new app versions on GitHub"
        hint="Once a day. Score takes only an app with the right signature, and your phones get it from Score."
        on={put.isPending ? put.variables : updates.data.on}
        onChange={(on) => {
          check.reset()
          put.mutate(on)
        }}
      />
      <SettingRow
        name={name}
        hint={
          <span role="status">
            {error ? settingProblem(error, 'This is gone. Reload the page.').text : hint}
          </span>
        }
      >
        <button
          type="button"
          className="btn sm"
          disabled={!updates.data.setUp || check.isPending}
          onClick={() => {
            put.reset()
            check.mutate()
          }}
        >
          {check.isPending ? 'Checking…' : 'Check now'}
        </button>
      </SettingRow>
    </section>
  )
}
