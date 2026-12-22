import type { CopyBlocker } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { blockersNow, hermesLeftQuery, leaveInHermes, useReadAgain } from './move-queries.ts'
import { BlockerList } from './MoveFirst.tsx'
import { focusBack, MoveFrame } from './MoveFrame.tsx'

/** Takes an agent out of Score's team and leaves Hermes as it is. */
export function LeaveDialog({
  agentId,
  name,
  onClose,
}: {
  agentId: string
  name: string
  onClose: (left: boolean) => void
}) {
  const client = useQueryClient()
  const readAgain = useReadAgain(agentId)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [blockers, setBlockers] = useState<CopyBlocker[]>([])

  async function leave() {
    setBusy(true)
    setProblem(null)
    setBlockers([])
    try {
      await leaveInHermes(client, agentId)
      readAgain()
      onClose(true)
    } catch (error) {
      const now = blockersNow(error)
      setBlockers(now ?? [])
      setProblem(
        now
          ? `${name} can’t leave yet. Change these first:`
          : settingProblem(error, 'This agent can’t be left in Hermes on this Score.').text,
      )
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title={`Leave ${name} in Hermes`}
      onClose={busy ? undefined : () => onClose(false)}
      foot={
        <>
          <button
            type="button"
            className="btn ghost bold-move-cancel"
            disabled={busy}
            onClick={() => onClose(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void leave()}
          >
            {busy ? 'Leaving…' : 'Leave in Hermes'}
          </button>
        </>
      }
    >
      <p>
        {name} leaves Score’s team. Its chats stay here. Nothing changes in Hermes: its profile,
        jobs and gateway go on.
      </p>
      <p className="muted">You can take it back in Settings, Connections.</p>
      {problem && <p role="alert">{problem}</p>}
      {blockers.length > 0 && <BlockerList blockers={blockers} agentId={agentId} />}
    </MoveFrame>
  )
}

/** In "Remove agent": what removing does in Hermes, and the way that doesn't. Nothing when the server has no such way. */
export function LeaveInstead({
  agentId,
  name,
  onLeft,
}: {
  agentId: string
  name: string
  onLeft: () => void
}) {
  const left = useQuery(hermesLeftQuery).data
  const [open, setOpen] = useState(false)
  if (!left?.onHermes.some((agent) => agent.agentId === agentId)) return null
  return (
    <div className="bold-move-instead" data-protected="block">
      <p>
        <b>Removing {name} deletes its profile in Hermes, too.</b> To take it out of Score’s team
        alone, leave it in Hermes.
      </p>
      <button type="button" id="agent-leave-open" className="btn sm" onClick={() => setOpen(true)}>
        Leave in Hermes…
      </button>
      {open && (
        <LeaveDialog
          agentId={agentId}
          name={name}
          onClose={(done) => {
            setOpen(false)
            if (done) onLeft()
            else focusBack('agent-leave-open')
          }}
        />
      )}
    </div>
  )
}
