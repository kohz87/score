import type { Devices } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { SettingSwitch } from '../SettingRow.tsx'
import { settingProblem } from '../setting-problem.ts'
import { TelegramAsk as Ask } from '../telegram/TelegramAsk.tsx'
import { AddressForm } from './AddressForm.tsx'
import { putDoor, startAnew } from './devices-queries.ts'

type Door = Devices['door']
const troubleOf = ({ trouble, port }: Door): string | null => {
  if (trouble === 'port_taken')
    return `Another program uses port ${port}, so no phone can connect. Score tries again by itself. Or switch this off and pick another port.`
  if (trouble === 'key_lost')
    return 'Score can’t read its own key any more, so no phone can connect. Start anew, then link your phones again.'
  if (trouble === 'failed')
    return 'The door couldn’t open. Score tries again by itself, and everything else goes on.'
  return null
}

/** The switch, the port and the outside address, and what the router needs. */
export function DoorCard({ door, phones }: { door: Door; phones: number }) {
  const client = useQueryClient()
  const [asking, setAsking] = useState<'on' | 'address' | 'anew' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const close = () => setAsking(null)
  const trouble = troubleOf(door)

  async function flip(next: boolean) {
    setProblem(null)
    if (next) return setAsking('on')
    close()
    try {
      await putDoor(client, { on: false })
    } catch (error) {
      setProblem(settingProblem(error, 'This is gone. Reload the page.').text)
    }
  }
  return (
    <section className="card" aria-labelledby="devices-door">
      <h3 id="devices-door">The door for the app</h3>
      <div className="bold-devices-switch" data-protected="flex">
        <SettingSwitch
          name="Linked phones can connect"
          hint={
            door.on
              ? 'Only a phone that you linked gets in. Everybody else is turned away before Score reads a word of theirs. Switching it off ends every connection at once.'
              : 'Off: Score doesn’t listen for phones at all.'
          }
          on={door.on}
          onChange={(next) => void flip(next)}
        />
        {asking === 'on' && !door.on && (
          <Ask
            label="Let linked phones connect"
            yes="Switch on"
            send={(password) => putDoor(client, { on: true, password })}
            onDone={close}
            onNo={close}
          >
            <p>
              Score then listens on port {door.port} of its computer, for linked phones only. A
              phone can write to your agents, give them tasks and answer what waits.
            </p>
          </Ask>
        )}
        {problem && <p role="alert">{problem}</p>}
      </div>
      {door.putBack && (
        <p role="status">
          Score was put back from a backup, copied or moved to another folder, so the door was shut
          and every phone removed: switch it on and link your phones again.
        </p>
      )}
      {trouble && (
        <div className="row wrap" role="alert">
          <p className="grow">{trouble}</p>
          {door.trouble === 'key_lost' && asking !== 'anew' && (
            <button type="button" className="btn sm" onClick={() => setAsking('anew')}>
              Start anew
            </button>
          )}
        </div>
      )}
      {asking === 'anew' && (
        <Ask
          label="Start anew"
          yes="Start anew"
          send={(password) => startAnew(client, password)}
          onDone={close}
          onNo={close}
        >
          <p>
            Score makes a new key. {phones > 0 && 'Every linked phone is removed. '}The door is off
            until you switch it on.
          </p>
        </Ask>
      )}
      {door.strangers !== null && (
        <p role="status" data-key-tone="warn">
          Somebody unknown knocked {door.strangers.toLocaleString()} times in the last 24 hours.
          None of them got in. That is common for an open port. Another port outside makes it
          quieter.
        </p>
      )}
      {asking === 'address' ? (
        <AddressForm door={door} onDone={close} />
      ) : (
        <div className="row wrap bold-devices-address">
          <dl className="grow">
            <div>
              <dt>Port</dt>
              <dd>{door.port}</dd>
            </div>
            <div>
              <dt>Outside address</dt>
              <dd>
                {door.outside ? `${door.outside.host}:${door.outside.port}` : 'None: only at home'}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className="btn sm"
            disabled={door.on}
            onClick={() => setAsking('address')}
          >
            Change
          </button>
          {door.on && <p className="small muted">Switch it off to change these.</p>}
        </div>
      )}
      <Router door={door} />
    </section>
  )
}

/** The port of this page, when its address has one. A router must never send that one here. */
const pagePort = () => window.location.port
function Router({ door: { port, outside, home } }: { door: Door }) {
  const from = outside?.port ?? port
  const here = home.length ? ` (${home.join(' or ')})` : ''
  const others = [...new Set(['8750', '8795', pagePort()])].filter(
    (one) => one !== '' && one !== String(port),
  )
  return (
    <div className="bold-devices-router">
      <h4>To reach Score away from home</h4>
      <ol>
        <li>
          <span aria-hidden>1.</span>
          <span>
            In your router, forward this one port to the computer that Score runs on{here}: TCP{' '}
            {from}
            {from === port ? '' : ` outside to ${port} there`}. That computer then needs a fixed
            address, which most routers can give it (“DHCP reservation”).
          </span>
        </li>
        <li>
          <span aria-hidden>2.</span>
          <span>
            Never forward {others.join(', ')} or any other port of Score: those are not made for the
            open internet.
          </span>
        </li>
        <li>
          <span aria-hidden>3.</span>
          <span>
            Type the address your home has outside under “Outside address”, before you link a phone.
          </span>
        </li>
      </ol>
      <p className="small muted">
        Score can’t check from in here whether it is reachable from outside, and it asks no outside
        service. Try it with your phone on mobile data.
      </p>
    </div>
  )
}
