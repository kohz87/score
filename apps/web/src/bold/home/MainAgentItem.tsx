import { useNavigate } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { homeQuery } from './home-queries.ts'
import { useChooseMain } from './use-choose-main.ts'

/** In an agent's ⋯ menu: make it the main agent, or go to Home when it is. Nothing for one that can't be it. */
export function MainAgentItem({ agentId, close }: { agentId: string; close: () => void }) {
  const home = useStreamQuery(homeQuery).data
  const navigate = useNavigate()
  const { choose, busy, error } = useChooseMain()
  if (!home?.candidates.includes(agentId)) return null
  const isMain = home.main?.agentId === agentId
  return (
    <>
      <button
        type="button"
        role="menuitem"
        disabled={busy}
        onClick={() =>
          void (isMain ? Promise.resolve(true) : choose(agentId)).then((done) => {
            if (!done) return
            close()
            void navigate('/b/home')
          })
        }
      >
        {isMain ? 'Open Home' : 'Make it the main agent'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  )
}
