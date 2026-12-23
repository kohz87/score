import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

export type Joined = { name: string; note?: string }

/** Says once that this agent was just added. The history entry forgets it, so a reload doesn't say it again. */
export function JoinedNotice() {
  const navigate = useNavigate()
  const { pathname, search, hash, state } = useLocation()
  const told = (state as { joined?: Joined } | null)?.joined
  const [joined] = useState(told)
  useEffect(() => {
    if (told) void navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [told, pathname, search, hash, navigate])
  if (!joined) return null
  return (
    <p className="small muted" role="status">
      {joined.name} joined the team.{joined.note && ` ${joined.note}`}
    </p>
  )
}
