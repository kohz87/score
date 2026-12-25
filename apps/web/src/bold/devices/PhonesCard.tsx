import type { Devices, LinkedPhone } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { TelegramAsk as Ask } from '../telegram/TelegramAsk.tsx'
import { removePhone } from './devices-queries.ts'
import { LinkPhone } from './LinkPhone.tsx'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
const moment = (iso: string) =>
  new Date(iso).toLocaleString([], {
    ...{ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  })
const PLACE = { home: 'at home', outside: 'from outside' } as const

function seenLine({ here, lastSeenAt, lastPlace }: LinkedPhone): string {
  const place = lastPlace ? ` ${PLACE[lastPlace]}` : ''
  if (here) return `connected now${place}`
  return lastSeenAt ? `last seen ${moment(lastSeenAt)}${place}` : 'not seen yet'
}

/** The phones that are linked, and linking one more. */
export function PhonesCard({ devices }: { devices: Devices }) {
  const { phones, door, link } = devices
  return (
    <section className="card" aria-labelledby="devices-phones">
      <h3 id="devices-phones">Linked phones</h3>
      {phones.length === 0 ? (
        <p>No phone is linked.</p>
      ) : (
        <ul className="bold-devices-phones">
          {phones.map((phone) => (
            <Phone key={phone.id} phone={phone} />
          ))}
        </ul>
      )}
      <LinkPhone open={door.open} outside={door.outside !== null} link={link} phones={phones} />
      <p className="small muted">
        A phone can’t change settings, rules, keys, passwords or devices, and it reaches no terminal
        and no files of your code.
      </p>
    </section>
  )
}

function Phone({ phone }: { phone: LinkedPhone }) {
  const client = useQueryClient()
  const [asking, setAsking] = useState(false)
  return (
    <li>
      <div className="row wrap">
        <span className="grow">
          <b>{phone.name}</b>
          <span className="small muted">
            Linked {day(phone.linkedAt)} · {seenLine(phone)}
          </span>
          {!phone.approves && (
            <span className="small muted">
              It has no fingerprint reader, so it can only refuse.
            </span>
          )}
        </span>
        {!asking && (
          <button
            type="button"
            className="btn sm"
            aria-label={`Remove ${phone.name}`}
            onClick={() => setAsking(true)}
          >
            Remove
          </button>
        )}
      </div>
      {asking && (
        <Ask
          label={`Remove ${phone.name}`}
          password={false}
          yes="Remove"
          send={() => removePhone(client, phone.id)}
          onNo={() => setAsking(false)}
        >
          <p>
            It is locked out at once, also when it is connected now. To use it again you link it
            anew.
          </p>
        </Ask>
      )}
    </li>
  )
}
