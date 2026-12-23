import type { AppDetail } from '@score/contract'
import { LINKS } from './app-words.ts'
import { AsksCard } from './AsksCard.tsx'
import { DeleteCard } from './DeleteCard.tsx'
import { FreshCard } from './FreshCard.tsx'
import { NameCard } from './NameCard.tsx'
import { VersionsCard } from './VersionsCard.tsx'

/** The settings of an app: a view of their own, without the running app (RT.U3-7, U3-4f). */
export function AppSettings({ app }: { app: AppDetail }) {
  return (
    <div className="app-under app-settings">
      <div>
        <NameCard app={app} />
        <FreshCard app={app} />
        <AsksCard app={app} />
      </div>
      <div>
        <section className="card" aria-labelledby="app-sites">
          <h2 id="app-sites">Sites it may reach</h2>
          <p className="app-quiet">None. The app cannot reach the network.</p>
          <p className="app-quiet">{LINKS}</p>
        </section>
        {app.problems.length > 0 && (
          <section className="card" aria-labelledby="app-problems">
            <h2 id="app-problems">What doesn’t work in this page</h2>
            <ul className="app-problems">
              {app.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </section>
        )}
        <VersionsCard app={app} />
        <DeleteCard app={app} />
      </div>
    </div>
  )
}
