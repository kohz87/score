import type { AgentSummary } from '@score/contract'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { agentDisplayName } from './bold-agents.ts'
import { boldAgentScreenLink, boldAgentWorkspaceLink } from './bold-links.ts'
import { agentsOfFile, openItem, party } from './bold-workbench-model.ts'
import { useBoldWorkbench } from './bold-workbench-queries.ts'
import { AgentName } from './BoldWorkbenchAgentName.tsx'
import { CodeView } from './BoldWorkbenchCodeView.tsx'
import { DraftFile } from './BoldWorkbenchFile.tsx'
import { LooseComments } from './BoldWorkbenchLooseComments.tsx'
import { ScreenView } from './BoldWorkbenchScreenView.tsx'
import { agentFile } from './chats/files-model.ts'
import { OpenRunFile } from './code/ChangeCard.tsx'
import { TypedBlockFile } from './chats/TypedBlockFile.tsx'
import { CopyButton, PanelFileFrame } from './PanelFileFrame.tsx'
import './bold-workbench.css'

type Asked = {
  jobId: string | null
  work: string | null
  file: string | null
  agents: AgentSummary[]
  /** The job's agents, whose new screens refresh this one. */
  agentIds: readonly string[]
  visible: boolean
}

function Note({ children, alert = false }: { children: ReactNode; alert?: boolean }) {
  return (
    <p className="bold-file-note" role={alert ? 'alert' : 'status'}>
      {children}
    </p>
  )
}

/**
 * The File tab: one result of the job (a changed file, a file an agent handed over, or an agent's screen), or a file of an
 * agent's folder, as what it is, beside the chat. Results come from the job's Workbench read, which the server derives
 * from recorded work.
 */
export function PanelFile({
  onBack,
  list = 'results',
  cue,
  ...asked
}: Asked & {
  onBack: () => void
  /** Where the way back leads. */
  list?: 'results' | 'files'
  /** Over the chat: the cue of a card that waits in it. */
  cue?: ReactNode
}) {
  // The way back stays the same node from "Loading…" to the file and from one file to the next, so focus stays on it.
  return (
    <div className="bold-panel-file" data-testid="panel-file">
      <div className="bold-file-way">
        <button type="button" className="bold-file-back" onClick={onBack}>
          <span aria-hidden="true">‹</span> {list === 'files' ? 'All files' : 'All results'}
        </button>
        {cue}
      </div>
      {asked.work === 'file' ? (
        <AgentFile name={asked.file} agents={asked.agents} />
      ) : asked.work === 'typed' ? (
        <TypedBlockFile name={asked.file} agents={asked.agents} />
      ) : (
        <OpenFile {...asked} />
      )}
    </div>
  )
}

/** A file of an agent's folder that a message names (RT.U1-13): read from the folder, whatever the job made. */
function AgentFile({ name, agents }: { name: string | null; agents: AgentSummary[] }) {
  const file = agentFile(name)
  if (!file)
    return (
      <div className="bold-file-scroll">
        <Note alert>This link names no file.</Note>
      </div>
    )
  const id = `file:${name}`
  const draft = {
    kind: 'draft' as const,
    ...{ id, agentId: file.agentId, title: file.path, at: '' },
    target: { kind: 'workspace' as const, path: file.path, folder: file.folder },
  }
  return (
    <DraftFile key={id} draft={draft} agent={agents.find((agent) => agent.id === file.agentId)} />
  )
}

function OpenFile({ jobId, work, file, agents, agentIds, visible }: Asked) {
  const byId = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const data = useBoldWorkbench(jobId, visible, agentIds, work === 'screen')
  const { workbench, retry } = data
  const item = workbench ? openItem(workbench, work, file) : null
  // A file handed over a moment ago is not in a read made before it: look once more before saying it isn't there.
  const wanted = `${jobId} ${work} ${file}`
  const [looked, setLooked] = useState<string | null>(null)
  const looking = useRef<string | null>(null)
  const unseen = workbench !== undefined && item === null && file !== null && looked !== wanted
  useEffect(() => {
    if (!unseen || looking.current === wanted) return
    looking.current = wanted
    void retry().then(() => setLooked(wanted))
  }, [retry, unseen, wanted])

  if (!item) {
    let note: ReactNode
    if (jobId === null) note = <Note>Pick a job in the chat to see what it made.</Note>
    else if (data.failed)
      note = (
        <div className="bold-file-note" role="alert">
          <p>Couldn’t load this file.</p>
          <button type="button" className="btn sm" onClick={() => void retry()}>
            Retry
          </button>
        </div>
      )
    else if (!workbench || unseen) note = <Note>Loading…</Note>
    else if (file !== null)
      note = <Note alert>This isn’t among the job’s results. It may have been removed.</Note>
    else note = <Note>Nothing to show in this job yet.</Note>
    return <div className="bold-file-scroll">{note}</div>
  }

  const stale = data.failed && <Note alert>This may be out of date: it couldn’t be refreshed.</Note>
  if (item.kind === 'draft')
    return <DraftFile key={item.draft.id} draft={item.draft} agent={byId.get(item.draft.agentId)} />
  if (item.kind === 'screen') {
    const { frame, live } = item.screen
    const agent = byId.get(frame.agentId)
    return (
      <PanelFileFrame
        name={`${agent ? agentDisplayName(agent) : frame.agentId}’s screen`}
        tag={
          live && (
            <span className="bold-bench-live">
              <span className="livedot" aria-hidden="true" />
              Live
            </span>
          )
        }
        tools={
          <Link className="btn sm" to={boldAgentScreenLink(frame.agentId)}>
            Open full screen and replay
          </Link>
        }
        foot={<span>Read-only · you’re watching</span>}
      >
        {stale}
        <ScreenView screen={item.screen} agent={agent} />
      </PanelFileFrame>
    )
  }
  const authors = agentsOfFile(item.file)
  return (
    <PanelFileFrame
      name={item.file.path}
      tools={
        <>
          {item.file.lines.length > 0 && (
            <CopyButton text={item.file.lines.map((line) => line.text).join('\n')} />
          )}
          <OpenRunFile runId={item.file.lastRunId} path={item.file.path} />
          {authors[0] && (
            <Link className="btn sm" to={boldAgentWorkspaceLink(authors[0])}>
              Files
            </Link>
          )}
        </>
      }
      foot={
        <>
          <span className="bold-bench-authors">
            {authors.map((id) => (
              <AgentName key={id} agent={party(byId, id)} id={id} />
            ))}
          </span>
          <span>Read-only · the lines Score saw</span>
        </>
      }
    >
      {stale}
      <CodeView file={item.file} agents={byId} />
      <LooseComments comments={workbench!.looseComments} agents={byId} />
    </PanelFileFrame>
  )
}
