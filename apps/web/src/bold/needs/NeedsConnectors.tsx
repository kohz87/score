import { Link } from 'react-router'
import type { WaitingProgram } from '../connectors/program-model.ts'
import type { EndedSignIn } from '../connectors/sign-in-model.ts'
import { PinCard } from '../room/PinCards.tsx'

/** Asks nothing itself: what there is to decide, and the password for it, are on the connector's page. */
const OpenConnector = ({ id }: { id: string }) => (
  <div className="row wrap">
    <Link className="btn sm primary" to={`/b/connectors?connector=${encodeURIComponent(id)}`}>
      Open the connector
    </Link>
  </div>
)

/**
 * The connectors that wait for a person, as a group of the panel: one card for each sign-in that ended (RT.R3-10), and one
 * for each program on this computer that waits for a yes (RT.R3-11).
 */
export function NeedsConnectors({
  ended,
  programs,
}: {
  ended: readonly EndedSignIn[]
  programs: readonly WaitingProgram[]
}) {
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
              <OpenConnector id={id} />
            </PinCard>
          )
        })}
        {programs.map(({ id, name, since }) => (
          <PinCard
            key={id}
            pinKey={`program:${id}`}
            since={since}
            label={`${name} waits for your approval`}
          >
            <div className="bold-request-head">
              <b>{name} waits for your approval</b>
            </div>
            <span>
              It is a program on this computer. Look at what it would run and approve it on its
              page. Until then its tools do nothing.
            </span>
            <OpenConnector id={id} />
          </PinCard>
        ))}
      </div>
    </section>
  )
}
