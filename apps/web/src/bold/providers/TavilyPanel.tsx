import type { WebSearchServices } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { KeyForm } from './KeyForm.tsx'
import { deleteTavilyKey, putTavilyKey } from './web-search-queries.ts'

/** What Tavily needs: a key of the person's own. `onReady`: a key was saved. */
export function TavilyPanel({
  tavily,
  onReady,
  onClose,
}: {
  tavily: WebSearchServices['tavily']
  onReady: () => void
  onClose: () => void
}) {
  const client = useQueryClient()
  const { last4, keyLost } = tavily
  const [open, setOpen] = useState(last4 === null)
  const [notice, setNotice] = useState('')
  return (
    <div className="bold-search-service">
      <div className="row wrap">
        {last4 !== null ? (
          <span>Key …{last4}</span>
        ) : (
          <p>
            {keyLost
              ? 'Its key can’t be read any more. Add it again.'
              : 'It needs a key of your own. You get one with an account at tavily.com.'}
          </p>
        )}
        {!open && (
          <button type="button" className="btn sm" onClick={() => setOpen(true)}>
            {last4 !== null ? 'Change or remove key' : 'Add key'}
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {open && (
        <KeyForm
          target={{
            label: tavily.label,
            stored: last4 !== null || keyLost,
            save: (body) => putTavilyKey(client, body),
            remove: (password) => deleteTavilyKey(client, password),
          }}
          onClose={() => {
            setOpen(false)
            onClose()
          }}
          onDone={(what) => {
            setOpen(false)
            setNotice(`Key ${what}.`)
            if (what === 'saved') onReady()
          }}
        />
      )}
    </div>
  )
}
