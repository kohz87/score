import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StreamContext } from '../../data/query-client.ts'
import { createStreamClient } from '../../data/stream.ts'
import '../bold.css'
import { AppFrame } from './AppFrame.tsx'

// `AppFrame` alone on a page, for e2e/v2-app-frame.spec.ts, until the screens around it exist (RT.U3-7).
// `?apps=a,b`: these apps beside each other; `&looking`: as a version nobody has accepted; `&still`: without scripts.
// `tell` stands in for the stream.

const source = new EventTarget()
const client = createStreamClient({
  EventSourceImpl: class {
    constructor() {
      return Object.assign(source, { close() {} })
    }
  } as never,
})
Object.assign(window, {
  tell(type: string, data: unknown) {
    const frame = { seq: 1, ts: '2026-12-23T08:00:00.000Z', type, data }
    source.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(frame), lastEventId: '1' }))
  },
})

const asked = new URLSearchParams(location.search)
function Trial() {
  const [open, setOpen] = useState<'password' | 'text' | null>(null)
  const [shown, setShown] = useState(true)
  return (
    <div data-ui="bold" style={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      <header>
        {(['password', 'text'] as const).map((what) => (
          <button key={what} type="button" onClick={() => setTimeout(() => setOpen(what), 300)}>
            Ask for a {what}
          </button>
        ))}
        <button type="button" onClick={() => setShown(false)}>
          Leave
        </button>
      </header>
      {shown && (
        <main style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          {asked
            .get('apps')!
            .split(',')
            .map((id) => (
              <AppFrame
                key={id}
                {...{ id, name: id, version: 1, runs: !asked.has('still') }}
                looking={asked.has('looking')}
              />
            ))}
        </main>
      )}
      {open && (
        <div
          role="dialog"
          aria-label="Delete"
          style={{ position: 'absolute', inset: '30% 30% auto', background: 'var(--panel)' }}
        >
          <input type={open} aria-label="Answer" autoFocus />
          <button type="button" onClick={() => setOpen(null)}>
            Done
          </button>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StreamContext value={{ client, queries: null as never }}>
      <Trial />
    </StreamContext>
  </StrictMode>,
)
