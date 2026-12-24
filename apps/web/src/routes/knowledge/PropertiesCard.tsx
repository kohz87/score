import type { AgentSummary, KnowledgeAccess } from '@score/contract'
import { useId, type ReactNode } from 'react'
import { Link } from 'react-router'
import { folderOf } from './knowledge-paths.ts'
import { knowledgeFailure, useKnowledgeActions, useKnowledgeTree } from './knowledge-queries.ts'
import { isMemory, movePlaces, readerOf } from './memory/memory-places.ts'
import { useAgentMemory } from './memory/memory-queries.ts'
import { MemoryOrigin, MemoryRows } from './memory/MemoryProperties.tsx'
import { TagField } from './TagField.tsx'

const ACCESS: readonly (readonly [KnowledgeAccess, string])[] = [
  ['edit', 'Read and edit'],
  ['read', 'Only read'],
  ['none', 'Not see it'],
]

/** Where the note is, its tags, what agents may do with it, who changed it: the same card for a note and a file. */
export function PropertiesCard({
  path,
  tags,
  access,
  agentAccess,
  agents,
  changed,
  onFolder,
  onTag,
  children,
}: {
  path: string
  /** Null for a file: it has no place for tags that other programs would read too. */
  tags: readonly string[] | null
  access: KnowledgeAccess
  /** Settings' switch for agents (undefined until it is read). */
  agentAccess: boolean | undefined
  agents: readonly AgentSummary[]
  changed: ReactNode
  /** Moves it into that folder ('' = the top level). */
  onFolder: (folder: string) => void
  onTag?: ((tag: string) => void) | undefined
  children?: ReactNode
}) {
  const id = useId()
  const folder = folderOf(path)
  const tree = useKnowledgeTree()
  const reader = readerOf(tree.data, agents, path)
  const memory = useAgentMemory(reader?.agentId ?? null)
  const inMemory = isMemory(tree.data, path)
  return (
    <section className="kn-panel kn-properties" aria-labelledby={`${id}-head`}>
      <h3 id={`${id}-head`}>Properties</h3>
      <div className="kn-prop">
        <label htmlFor={`${id}-folder`}>Folder</label>
        <select
          id={`${id}-folder`}
          value={folder}
          onChange={(event) => onFolder(event.target.value)}
        >
          <option value="">Top level</option>
          {movePlaces(tree.data, agents, folder, tags !== null).map((place) => (
            <option key={place.path} value={place.path}>
              {place.label}
            </option>
          ))}
        </select>
      </div>
      <div className="kn-prop">
        {tags === null ? (
          <>
            <span className="kn-prop-name">Tags</span>
            <span className="kn-muted">Only notes have tags.</span>
          </>
        ) : (
          <>
            <label htmlFor={`${id}-tags`}>Tags</label>
            <TagField path={path} tags={tags} id={`${id}-tags`} onTag={onTag} />
          </>
        )}
      </div>
      {inMemory ? (
        <MemoryRows path={path} reader={reader} memory={memory.data} />
      ) : (
        <AccessRow path={path} access={access} agentAccess={agentAccess} isFile={tags === null} />
      )}
      <div className="kn-prop">
        <span className="kn-prop-name">Changed</span>
        <div>{changed}</div>
      </div>
      {inMemory && <MemoryOrigin path={path} reader={reader} memory={memory.data} />}
      {children}
    </section>
  )
}

/** What agents may do with it. */
function AccessRow({
  path,
  access,
  agentAccess,
  isFile,
}: {
  path: string
  access: KnowledgeAccess
  agentAccess: boolean | undefined
  isFile: boolean
}) {
  const id = useId()
  const { setAccess } = useKnowledgeActions()
  // Agents never change a file, so for one there are two choices.
  const choices = isFile ? ACCESS.slice(1) : ACCESS
  const shown = isFile && access === 'edit' ? 'read' : access
  return (
    <div className="kn-prop">
      <label htmlFor={id}>Agents may</label>
      <div>
        <select
          id={id}
          value={agentAccess === false ? 'none' : shown}
          disabled={agentAccess === false || setAccess.isPending}
          onChange={(event) =>
            setAccess.mutate({ path, access: event.target.value as KnowledgeAccess })
          }
        >
          {choices.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {agentAccess === false && (
          <p className="kn-muted">
            Knowledge is off for agents. <Link to="/b/settings/system">Change</Link>
          </p>
        )}
        {agentAccess !== false && shown === 'none' && (
          <p className="kn-muted">
            Holds in Score. An agent that runs commands on this computer could still open the file.
          </p>
        )}
        {setAccess.isError && (
          <p role="alert">{knowledgeFailure(setAccess.error, 'change what agents may do')}</p>
        )}
      </div>
    </div>
  )
}
