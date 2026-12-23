import type { AppSummary } from '@score/contract'
import { Link } from 'react-router'
import { appsLink } from './app-links.ts'
import { AppPicture, type PictureMay } from './AppPicture.tsx'

/** One app in the grid (RT.U3-7): the prototype's card. */
export function AppCard({ app, runs }: { app: AppSummary; runs: PictureMay }) {
  const { id, name, from, version, waiting, refresh, asksModel } = app
  return (
    <article className="card app-card">
      <AppPicture id={id} version={version} may={runs} />
      {/* Its own room is the whole card: a page can't lie inside a link. */}
      <Link className="app-card-name" to={appsLink(id)} dir="auto">
        {name}
      </Link>
      <span className="app-card-from" dir="auto">
        {from ? `From ${from.title} · version ${version}` : `Version ${version}`}
      </span>
      <span className="app-card-pills">
        <span>{refresh === 'never' ? 'Static' : 'Refreshes'}</span>
        {asksModel && <span>Asks a model</span>}
        {waiting !== null && <span className="app-card-new">Version {waiting} is ready</span>}
      </span>
    </article>
  )
}
