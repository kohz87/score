import type { KnowledgeAccess } from '@score/contract'
import { useId, type ReactNode } from 'react'
import { Link } from 'react-router'
import { folderOf } from './knowledge-paths.ts'
import { knowledgeFailure, useKnowledgeActions, useKnowledgeTree } from './knowledge-queries.ts'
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
  changed: ReactNode
  /** Moves it into that folder ('' = the top level). */
  onFolder: (folder: string) => void
  onTag?: ((tag: string) => void) | undefined
  children?: ReactNode
}) {
  const id = useId()
  const folder = folderOf(path)
  const tree = useKnowledgeTree()
  const { setAccess } = useKnowledgeActions()
  const folders = [...new Set([...(tree.data?.folders ?? []), folder])].filter(Boolean)
  // Agents never change a file, so for one there are two choices.
  const choices = tags === null ? ACCESS.slice(1) : ACCESS
  const shown = tags === null && access === 'edit' ? 'read' : access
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
          {folders
            .sort((a, b) => a.localeCompare(b))
            .map((item) => (
              <option key={item} value={item}>
                {item.replaceAll('/', ' / ')}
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
      <div className="kn-prop">
        <label htmlFor={`${id}-access`}>Agents may</label>
        <div>
          <select
            id={`${id}-access`}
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
              Holds in Score. An agent that runs commands on this computer could still open the
              file.
            </p>
          )}
          {setAccess.isError && (
            <p role="alert">{knowledgeFailure(setAccess.error, 'change what agents may do')}</p>
          )}
        </div>
      </div>
      <div className="kn-prop">
        <span className="kn-prop-name">Changed</span>
        <div>{changed}</div>
      </div>
      {children}
    </section>
  )
}
