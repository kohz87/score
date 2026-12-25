import type { Devices, LinkedPhone, PhoneLinkCode } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { QrCode } from '../../components/QrCode.tsx'
import { TelegramAsk as Ask } from '../telegram/TelegramAsk.tsx'
import { confirmPhone, endLink, newLink } from './devices-queries.ts'

const at = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The password, the QR code, and the person's yes to the phone that read it. */
export function LinkPhone({
  open,
  outside,
  link,
  phones,
}: {
  open: boolean
  outside: boolean
  link: Devices['link']
  phones: readonly LinkedPhone[]
}) {
  const client = useQueryClient()
  /** Only here: the server never tells it again. */
  const [code, setCode] = useState<PhoneLinkCode | null>(null)
  const [asking, setAsking] = useState(false)
  /** The phones there were, to say which one is new. */
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null)
  const stop = () => {
    setCode(null)
    void endLink(client).catch(() => undefined)
  }
  if (asking)
    return (
      <Ask
        label="Link a phone"
        yes="Show the code"
        send={async (password) => {
          setBefore(new Set(phones.map(({ id }) => id)))
          setCode(await newLink(client, password))
        }}
        onDone={() => setAsking(false)}
        onNo={() => setAsking(false)}
      >
        <p>
          The phone has to be in your home network now. It can then write to your agents, give them
          tasks and answer what waits, wherever it is.
        </p>
        {!outside && (
          <p role="status">
            You haven’t typed an outside address, so this phone will reach Score at home only.
          </p>
        )}
      </Ask>
    )
  const live = code !== null && link?.id === code.id
  const stopped = live && link.stopped
  if (live && link.asks && !stopped)
    return (
      <Ask
        label="Is this your phone?"
        password={false}
        yes="Yes, that is my phone"
        no="No"
        send={() => confirmPhone(client, { id: link.id, number: link.asks!.number })}
        onDone={() => setCode(null)}
        onNo={stop}
      >
        <p role="status">“{link.asks.name}” read the code. Its screen has to show this number:</p>
        <p className="bold-devices-number mono">{link.asks.number}</p>
        <p className="small muted">
          If your phone shows another number or none, press No. Then somebody else has read the
          code.
        </p>
      </Ask>
    )
  if (live && !stopped)
    return (
      <div
        className="bold-telegram-ask"
        data-protected="flex"
        role="group"
        aria-label="Link a phone"
      >
        <p>Open the Score app on your phone and scan this code.</p>
        <QrCode text={code.code} label="Code for linking a phone" />
        <p className="small muted" role="status">
          Waiting for your phone. The code works once, until {at(code.until)}, and only while this
          page is open. Show it to nobody.
        </p>
        <div className="row wrap">
          <button type="button" className="btn ghost" onClick={stop}>
            Cancel
          </button>
        </div>
      </div>
    )
  const added = before && phones.find(({ id }) => !before.has(id))
  return (
    <>
      {added && <p role="status">{added.name} is linked.</p>}
      {stopped && !added && (
        <p role="status">The phone stopped. Nothing was linked. To try again, make a new code.</p>
      )}
      {code && !added && !stopped && (
        <p role="status">The code is no longer valid, and no phone was linked with it.</p>
      )}
      <div className="row wrap">
        <button
          type="button"
          className={phones.length ? 'btn' : 'btn primary'}
          disabled={!open}
          onClick={() => setAsking(true)}
        >
          Link a phone
        </button>
        {!open && <p className="small muted">Let linked phones connect first.</p>}
      </div>
    </>
  )
}
