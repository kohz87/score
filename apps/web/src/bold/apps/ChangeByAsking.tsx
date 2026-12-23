import type { AppDetail } from '@score/contract'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { boldOneToOneLink } from '../bold-links.ts'
import { changeWords, draftChange } from './change-draft.ts'

type Outcome = 'copied' | 'not copied' | 'failed'

/** "Change it by asking" (RT.U3-7): the request is written in the chat, never beside a running app (U3-4f). */
export function useChangeByAsking({ name, madeBy }: AppDetail) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  if (!madeBy) return { button: null, note: null }

  async function ask() {
    setBusy(true)
    setOutcome(null)
    try {
      const what = await draftChange(madeBy!.id, name)
      if (what === 'written') return void navigate(boldOneToOneLink(madeBy!.id))
      setOutcome(what)
    } catch {
      setOutcome('failed')
    } finally {
      setBusy(false)
    }
  }
  const words = {
    copied: `You were already writing to ${madeBy.name}, so your text stays as it is. The first words of your request are copied: paste them there.`,
    'not copied': `You were already writing to ${madeBy.name}, so your text stays as it is. Begin your request with: ${changeWords(name)}`,
    failed: `Score couldn’t open the chat with ${madeBy.name}. Try again.`,
  }
  return {
    button: (
      <button type="button" className="btn sm" disabled={busy} onClick={() => void ask()}>
        Change it by asking
      </button>
    ),
    note: outcome && (
      <div className="app-note">
        <p role={outcome === 'failed' ? 'alert' : 'status'}>{words[outcome]}</p>
        {outcome !== 'failed' && (
          <Link className="btn sm" to={boldOneToOneLink(madeBy.id)}>
            Open the chat
          </Link>
        )}
      </div>
    ),
  }
}
