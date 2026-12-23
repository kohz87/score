import { useRef, useState } from 'react'
import { useLocation, useParams } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { AppCard } from './AppCard.tsx'
import { AppPage } from './AppPage.tsx'
import { LOST, refusalOf, useApps, useDeleting, usePicturesRun } from './apps-queries.ts'
import { useScoreAsks } from './use-score-asks.ts'
import './apps.css'

/** `/b/apps`: every app; `/b/apps/:appId`: one of them (RT.U3-7). */
export function AppsPage() {
  const { appId } = useParams()
  return appId === undefined ? <AppGrid /> : <AppPage key={appId} id={appId} />
}

/** What the page of an app hands to the grid when it was deleted there. */
export interface Deleted {
  deletedApp: { id: string; name: string }
}

function AppGrid() {
  const list = useApps()
  const apps = list.data ?? []
  const page = useRef<HTMLDivElement>(null)
  const runs = usePicturesRun()
  // As the running app: no key typed into a question of Score's may reach a picture (U3-4b).
  const { away } = useScoreAsks(page)
  const deleted = (useLocation().state as Deleted | null)?.deletedApp
  return (
    <div className="page apps-page" data-ui-page="apps" ref={page}>
      <header>
        <h1>Apps</h1>
        <p className="bold-lede">
          Pages your agents made, kept as small apps. Use “Save as app” on any page in a chat. An
          app can refresh its data with a workflow, and you change it by asking.
        </p>
      </header>
      {deleted && list.data && !apps.some(({ id }) => id === deleted.id) && (
        <Undo key={deleted.id} {...deleted} />
      )}
      {list.isError && !list.data ? (
        <LoadProblem error={list.error} what="your apps" onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <p role="status">Loading your apps…</p>
      ) : apps.length === 0 ? (
        <p className="apps-none">Ask an agent for a page, then press Save as app.</p>
      ) : (
        <ul className="apps-grid">
          {apps.map((app) => (
            <li key={app.id}>
              <AppCard app={app} runs={away ? 'nothing' : runs ? 'run' : 'stand still'} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** There until the app is back, or the person goes elsewhere. */
function Undo({ id, name }: Deleted['deletedApp']) {
  const { undelete } = useDeleting()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function undo() {
    setBusy(true)
    setProblem(null)
    try {
      await undelete(id)
    } catch (failure) {
      setProblem(refusalOf(failure) ?? LOST)
      setBusy(false)
    }
  }
  return (
    <div className="app-note">
      <p role="status">“{name}” was deleted. Score keeps it for 30 days.</p>
      <button type="button" className="btn sm" disabled={busy} onClick={() => void undo()}>
        {busy ? 'Bringing it back…' : 'Undo'}
      </button>
      {problem && <p role="alert">{problem}</p>}
    </div>
  )
}
