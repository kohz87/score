import type { AgentSummary } from '@score/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useSystemStatus } from '../routes/settings/settings-queries.ts'
import type { Joined } from './agent-page/JoinedNotice.tsx'
import { AddedView } from './BoldAddAgentAdded.tsx'
import { AddAgentForm } from './BoldAddAgentForm.tsx'
import { SettingUp } from './BoldAddAgentHermes.tsx'
import { ImportProfilePanel } from './BoldAddAgentImportPanel.tsx'
import { runsResult, type AddedAgent } from './bold-add-agent-types.ts'
import { useAddAgent } from './use-add-agent.ts'
import './agent-page/score-agent.css'
import './bold-add-agent.css'

/**
 * The bold Team page's Add agent action (PLAN 11.8c, RT.CX-2). The button and `?add=agent` open one dialog over the same
 * Team route, so closing it keeps the person on the team and an address can be shared before the dialog opens.
 */
export function BoldAddAgent({
  agents,
  phone,
  first = false,
}: {
  agents: AgentSummary[]
  phone: boolean
  /** The empty page has the one button, in its middle: none here. */
  first?: boolean
}) {
  const [params, setParams] = useSearchParams()
  const trigger = useRef<HTMLButtonElement>(null)
  const open = params.get('add') === 'agent'
  const openDialog = () => {
    const next = new URLSearchParams(params)
    next.set('add', 'agent')
    setParams(next, { replace: true })
  }
  const close = () => {
    const next = new URLSearchParams(params)
    next.delete('add')
    setParams(next, { replace: true })
    requestAnimationFrame(() =>
      (trigger.current ?? document.querySelector<HTMLElement>('.page-empty .btn'))?.focus(),
    )
  }
  return (
    <>
      {!first && (
        <button ref={trigger} type="button" className="btn primary" onClick={openDialog}>
          <span aria-hidden="true">+</span> {phone ? 'Add' : 'Add an agent'}
        </button>
      )}
      {open && <BoldAddAgentDialog agents={agents} close={close} />}
    </>
  )
}

function BoldAddAgentDialog({ agents, close }: { agents: AgentSummary[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const navigate = useNavigate()
  // Nothing of Hermes until Score has said that there is one, so it doesn't come and go.
  const status = useSystemStatus().data
  const withoutHermes = !status || status.hermes.neverSeen === true
  const [importing, setImporting] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [askingClose, setAskingClose] = useState(false)
  const [added, setAdded] = useState<AddedAgent | null>(null)
  // A dialog closed while its agent was still being added doesn't take the person anywhere afterwards.
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    dialog.current?.showModal?.()
    // showModal focuses the first control, which is Close.
    dialog.current?.querySelector('input')?.focus()
    return () => void (here.current = false)
  }, [])
  const onAdded = useCallback(
    (agent: AddedAgent) => {
      if (!here.current) return
      if (agent.trouble) return setAdded(agent)
      const joined: Joined = { name: agent.name, ...(agent.note && { note: agent.note }) }
      // The address without the dialog first, so Back comes to the team and not to an empty form.
      close()
      void navigate(`/b/agents/${encodeURIComponent(agent.id)}`, { state: { joined } })
    },
    [close, navigate],
  )
  const form = useAddAgent(agents, withoutHermes, onAdded)
  const { create, runs } = form.hermes
  const busy = !added && (importing ? importBusy : form.draft.busy)
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="bold-add-dialog"
      aria-label="Add an agent"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) close()
      }}
    >
      {added ? (
        <AddedView added={added} close={close} />
      ) : (
        <>
          <header className="bold-add-head">
            <h2>Add an agent</h2>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => (busy ? setAskingClose(true) : close())}
            >
              Close
            </button>
          </header>
          {askingClose && busy && <ConfirmClose keep={() => setAskingClose(false)} close={close} />}
          {importing ? (
            <ImportProfilePanel
              agents={agents}
              back={() => setImporting(false)}
              onAdded={onAdded}
              onBusy={setImportBusy}
            />
          ) : create.operation ? (
            <SettingUp
              operation={create.operation}
              status={create.status}
              runs={runs}
              onDone={(id, outcome) =>
                onAdded({ id, name: id, style: create.sentStyle, ...runsResult(outcome) })
              }
            />
          ) : (
            <AddAgentForm
              form={form}
              withoutHermes={withoutHermes}
              onImport={() => setImporting(true)}
            />
          )}
        </>
      )}
    </dialog>
  )
}

function ConfirmClose({ keep, close }: { keep: () => void; close: () => void }) {
  return (
    <div
      className="bold-add-confirm"
      role="alertdialog"
      aria-labelledby="bold-add-confirm-title"
      aria-describedby="bold-add-confirm-note"
      data-protected="block"
    >
      <b id="bold-add-confirm-title">Close while it’s still running?</b>
      <span id="bold-add-confirm-note" className="small muted">
        Score is still working. An upload is discarded; setup already started keeps going in the
        background.
      </span>
      <div className="bold-add-confirm-actions">
        <button type="button" className="btn sm" onClick={keep} autoFocus>
          Keep waiting
        </button>
        <button type="button" className="btn sm primary" onClick={close}>
          Close anyway
        </button>
      </div>
    </div>
  )
}
