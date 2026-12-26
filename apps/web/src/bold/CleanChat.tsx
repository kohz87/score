import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useStreamQuery } from '../data/query-client.ts'
import { failureText } from './bold-task-edit-model.ts'
import { createDirectChat } from './direct/direct-queries.ts'
import { homeQuery } from './home/home-queries.ts'
import { useNewChat } from './home/use-new-chat.ts'

/**
 * Beside Start, where words from outside in a one-to-one are what makes it ask (RT.U5-6): a chat without them, where work given out
 * starts by itself. What waits goes on waiting. For the main agent that chat is Home, which may have been begun anew already.
 */
export function CleanChat({
  agentId,
  disabled,
  onHome = false,
}: {
  agentId: string
  disabled: boolean
  /** The line above that chat has the button already (`OutsideLine`). */
  onHome?: boolean
}) {
  const home = useStreamQuery(homeQuery).data
  const anew = useNewChat()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const main = home?.main?.agentId === agentId
  if (!home || (main && (onHome || !home.outside))) return null

  async function begin() {
    if (main) {
      if (await anew.begin()) await navigate('/b/home')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { id } = await createDirectChat(agentId)
      await navigate(`/b?with=${encodeURIComponent(agentId)}&chat=${encodeURIComponent(id)}`)
    } catch (failure) {
      setError(failureText(failure, 'begin a new chat'))
    } finally {
      setBusy(false)
    }
  }
  const opening = busy || anew.busy
  const said = error ?? anew.error
  return (
    <>
      <button
        type="button"
        className="btn sm ghost"
        aria-label={`New chat with ${agentId}`}
        disabled={disabled || opening}
        onClick={() => void begin()}
      >
        {opening ? 'Opening…' : onHome ? `New chat with ${agentId}` : 'New chat'}
      </button>
      {said && (
        <span className="bold-request-error" role="alert">
          {said}
        </span>
      )}
    </>
  )
}
