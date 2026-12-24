import { Link } from 'react-router'
import type { EndedSignIn } from '../connectors/sign-in-model.ts'
import { PinCard } from '../room/PinCards.tsx'

/** The connectors a person has to sign in to again (RT.R3-10): one card for each sign-in, as a group of the panel. */
export function NeedsConnectors({ ended }: { ended: readonly EndedSignIn[] }) {
  return (
    <section className="bold-needs-section" aria-label="Connectors">
      <div className="bold-needs-head">
        <b>Connectors</b>
      </div>
      <div className="bold-needs-slot bold-needs-fallback bold-needs-cards" data-protected="flex">
        {ended.map(({ group, id, names, since }) => {
          const name = names.join(' and ')
          return (
            <PinCard
              key={group}
              pinKey={`sign-in:${group}`}
              since={since}
              label={`Sign in again to ${name}`}
            >
              <div className="bold-request-head">
                <b>Sign in again to {name}</b>
              </div>
              <span>
                The service no longer takes the sign-in. Until you sign in again its tools do
                nothing.
              </span>
              <div className="row wrap">
                <Link
                  className="btn sm primary"
                  to={`/b/connectors?connector=${encodeURIComponent(id)}`}
                >
                  Open the connector
                </Link>
              </div>
            </PinCard>
          )
        })}
      </div>
    </section>
  )
}
