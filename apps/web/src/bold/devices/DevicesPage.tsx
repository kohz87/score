import type { Devices } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { AppCard } from './AppCard.tsx'
import { DoorCard } from './DoorCard.tsx'
import { devicesQuery } from './devices-queries.ts'
import { PhonesCard } from './PhonesCard.tsx'
import '../telegram/telegram.css'
import './devices.css'

/** Settings › Devices (decision 232): the door for the Score app, and the phones that may come through it. */
export function DevicesPage() {
  const devices = useQuery(devicesQuery)
  return (
    <div className="bold-devices">
      <h2 id="settings-devices">Devices</h2>
      <p className="muted">
        For the Score app on your phone. The web version never needs any of this.
      </p>
      {devices.isPending && <p role="status">Loading devices…</p>}
      {devices.isError && !devices.data && <p role="alert">Couldn’t load the devices.</p>}
      {devices.data && <Cards devices={devices.data} />}
    </div>
  )
}
const Cards = ({ devices }: { devices: Devices }) => (
  <>
    <DoorCard door={devices.door} phones={devices.phones.length} />
    <PhonesCard devices={devices} />
    <AppCard />
  </>
)
