import type { AgentSummary, CodeFolder } from '@score/contract'
import { useRef, useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { moveInMenu, useMenu } from '../room/menu-primitives.tsx'
import { written } from './code-words.ts'

const agentOf = (folder: CodeFolder, agents: readonly AgentSummary[]) =>
  agents.find(({ id }) => folder.ref === `agent:${id}`)

function Name({ folder, agents }: { folder: CodeFolder; agents: readonly AgentSummary[] }) {
  const agent = agentOf(folder, agents)
  return (
    <>
      {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
      <span className="code-ell">{written(folder.name)}</span>
    </>
  )
}

/** The folder whose files are shown: the agents' own first, then the projects. */
export function FolderSelect({
  folders,
  folder,
  agents,
  onChoose,
}: {
  folders: readonly CodeFolder[]
  folder: CodeFolder
  agents: readonly AgentSummary[]
  onChoose: (ref: string) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useMenu(open, setOpen, root, trigger)
  const groups = [
    ['Agents', folders.filter(({ ref }) => ref.startsWith('agent:'))],
    ['Projects', folders.filter(({ ref }) => ref.startsWith('project:'))],
  ] as const
  return (
    <div className="code-folder" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="code-folder-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Folder: ${written(folder.name)}`}
        onClick={() => setOpen(!open)}
      >
        <Name folder={folder} agents={agents} />
        <span className="code-turn" data-open="" aria-hidden="true" />
      </button>
      {open && (
        <div
          className="menu code-folder-menu"
          role="listbox"
          aria-label="Folder"
          onKeyDown={moveInMenu}
        >
          {groups.map(
            ([label, list]) =>
              list.length > 0 && (
                <div key={label} role="group" aria-label={label}>
                  <p className="code-group" aria-hidden="true">
                    {label}
                  </p>
                  {list.map((one) => (
                    <button
                      key={one.ref}
                      type="button"
                      role="option"
                      aria-selected={one.ref === folder.ref}
                      className="mi"
                      onClick={() => {
                        close()
                        onChoose(one.ref)
                      }}
                    >
                      <Name folder={one} agents={agents} />
                    </button>
                  ))}
                </div>
              ),
          )}
        </div>
      )}
    </div>
  )
}
