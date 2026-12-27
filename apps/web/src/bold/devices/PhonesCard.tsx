import type { Devices, LinkedPhone, PhoneAct } from '@score/contract'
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
  const { phones, door, link, acts } = devices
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
        Of your settings a phone changes three things: it can pause agents, and with a fingerprint
        let them go on or give one another of your models. It reads and writes your notes, and what
        agents remember. It can’t change rules, permissions, keys, passwords or devices, nor who may
        read a note, and it reaches no terminal and no files of your code.
      </p>
      {acts.length > 0 && (
        <details>
          <summary>What phones changed</summary>
          <ul className="bold-devices-phones">
            {acts.map((one, n) => (
              <li key={`${one.at} ${n}`}>
                <span className="grow">
                  <span>{actLine(one)}</span>
                  <span className="small muted">
                    {moment(one.at)} · from {one.phone}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

const NOTE_ACTS: Partial<Record<PhoneAct['act'], string>> = {
  note_save: 'was changed',
  note_new: 'was written',
  note_tag: 'got other tags',
  note_move: 'was moved or renamed',
  note_delete: 'was deleted',
  note_back: 'was brought back',
  note_restore: 'went back to an older version',
}

function actLine({ act, agent, detail }: PhoneAct): string {
  if (act === 'pause_all') return 'Everyone was paused'
  if (act === 'resume_all') return 'The pause of everyone ended'
  if (act === 'model') return `${agent} got another model, ${detail}`
  if (act === 'stop') return `${agent} was stopped${detail ? `: ${detail}` : ''}`
  const note = NOTE_ACTS[act]
  if (note) return `The note ${detail} ${note}`
  if (act === 'fact_correct') return `What ${agent} remembers was corrected`
  if (act === 'fact_forget') return `Something ${agent} remembered was forgotten`
  return `${agent} ${act === 'pause' ? 'was paused' : 'may work again'}`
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
              It has no fingerprint reader, so it can only refuse, and pause agents.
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
