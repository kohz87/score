import type { HomeResponse } from '@score/contract'
import { useNewChat } from './use-new-chat.ts'

const READ = { strangers: 'mail or messages of other people', web: 'words from the web' } as const

/** Since when this chat holds words from outside, what that means, and the one press that begins a clean one (RT.U5-6). */
export function OutsideLine({ outside }: { outside: NonNullable<HomeResponse['outside']> }) {
  const { begin, busy, error } = useNewChat()
  const at = new Date(outside.at)
  const isToday = at.toDateString() === new Date().toDateString()
  const since = at.toLocaleString(undefined, {
    ...(isToday ? {} : { month: 'short', day: 'numeric' }),
    ...{ hour: '2-digit', minute: '2-digit' },
  })
  return (
    <div className="bold-home-outside" data-protected="flex">
      <span>
        This chat holds {READ[outside.source]} since {since}. Work given out here waits for your
        Start.
      </span>
      <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void begin()}>
        {busy ? 'Opening…' : 'New chat'}
      </button>
      {error && (
        <span className="bold-home-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
