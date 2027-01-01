import { DOOR_PORT_MIN, OutsideHostSchema, type Devices } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { TelegramAsk as Ask } from '../telegram/TelegramAsk.tsx'
import { putAddress } from './devices-queries.ts'

type Outside = Devices['door']['outside']
const portOf = (text: string, least: number): number | null =>
  /^\d{1,5}$/.test(text) && Number(text) >= least && Number(text) <= 65535 ? Number(text) : null

/** "home.example.org" or "home.example.org:41000". A sentence when it can't be read. */
export function readOutside(text: string, port: number): { outside: Outside } | string {
  const typed = text.trim()
  if (typed === '') return { outside: null }
  const [, name, own] = /^(.*?)(?::([^:]*))?$/.exec(typed)!
  const host = OutsideHostSchema.safeParse(name)
  if (!host.success) return 'Type a name like home.example.org or an address like 203.0.113.7.'
  const outer = own === undefined ? port : portOf(own, 1)
  if (outer === null) return 'After the colon comes the port outside, a number up to 65535.'
  return { outside: { host: host.data, port: outer } }
}

export function AddressForm({ door, onDone }: { door: Devices['door']; onDone: () => void }) {
  const client = useQueryClient()
  const [port, setPort] = useState(String(door.port))
  const [outside, setOutside] = useState(
    door.outside === null
      ? ''
      : door.outside.port === door.port
        ? door.outside.host
        : `${door.outside.host}:${door.outside.port}`,
  )
  async function save(password: string) {
    const own = portOf(port.trim(), DOOR_PORT_MIN)
    if (own === null) throw new TypeError('port')
    const read = readOutside(outside, own)
    if (typeof read === 'string') throw new TypeError(read)
    return putAddress(client, { port: own, ...read, password })
  }
  const own = portOf(port.trim(), DOOR_PORT_MIN)
  const read = readOutside(outside, own ?? door.port)
  return (
    <Ask
      label="Port and outside address"
      yes="Save"
      blocked={own === null || typeof read === 'string'}
      send={save}
      onDone={onDone}
      onNo={onDone}
    >
      <div className="bold-devices-fields">
        <label>
          <span className="lab">Port on Score’s computer</span>
          <input
            className="field"
            inputMode="numeric"
            maxLength={5}
            value={port}
            onChange={(event) => setPort(event.target.value)}
          />
        </label>
        <label>
          <span className="lab">Outside address</span>
          <input
            className="field"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={260}
            placeholder="home.example.org"
            value={outside}
            onChange={(event) => setOutside(event.target.value)}
          />
        </label>
      </div>
      {own === null && <p role="status">The port is a number from {DOOR_PORT_MIN} to 65535.</p>}
      {typeof read === 'string' && <p role="status">{read}</p>}
      <p className="small muted">
        The outside address is a name or an address of your home, as you know it. Add “:41000” when
        your router uses another port outside. Leave it empty to use the app at home only. Score
        looks nothing up. Phones that are linked already keep the address they were given.
      </p>
    </Ask>
  )
}
