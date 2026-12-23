import type { AgentSummary, CodeFolder } from '@score/contract'
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { onTeam } from '../bold-agents.ts'
import { codeLink, remember, remembered } from './code-links.ts'
import { useFolders, useTabs } from './code-queries.ts'
import { written } from './code-words.ts'
import { FolderSelect } from './FolderSelect.tsx'
import { OpenFolder } from './OpenFolder.tsx'
import { folderKeyOf, partsOfKey, workUnderAll, type FolderKey } from './tabs-model.ts'
import './code-form.css'
import './code-page.css'

const NO_AGENTS: AgentSummary[] = []
const keyOf = ({ ref, root }: CodeFolder): FolderKey => folderKeyOf(ref, root ?? '')

/** `/b/code`: the folder opened last; `/b/code/:ref?path=&line=`: one of them, and in it a file (RT.U4-7). */
export function CodePage() {
  const { ref } = useParams()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const agents = (useStreamQuery(agentsQuery).data ?? NO_AGENTS).filter(onTeam)
  const { session, model } = useTabs()
  const list = useFolders()
  const folders = list.data ?? []
  /** A folder that isn't there any more, looked at for the texts left in it. */
  const [old, setOld] = useState<FolderKey | null>(null)

  const wanted = ref ?? remembered('folder')
  const known = folders.find((one) => one.ref === wanted)
  const folder = known ?? (ref ? undefined : (folders.find(({ root }) => root) ?? folders[0]))
  const key = folder && keyOf(folder)
  const path = search.get('path')
  const line = Number(search.get('line'))
  const first = path ? { path, line: Number.isInteger(line) && line > 0 ? line : null } : null
  const [asked, setAsked] = useState<{ key: FolderKey; first: typeof first } | null>(null)
  if (
    key !== undefined &&
    first &&
    (asked?.key !== key || asked.first?.path !== first.path || asked.first.line !== first.line)
  )
    // prettier-ignore
    setAsked({ key, first })

  useEffect(() => {
    if (folder) remember('folder', folder.ref)
  }, [folder])
  useEffect(() => {
    if (key === undefined || path === null) return
    session.open(key, path)
    // Once: the person may go to another file, and the address would bring them back to this one.
    setSearch({}, { replace: true })
  }, [key, path, session, setSearch])

  const choose = (next: string) => {
    setOld(null)
    void navigate(codeLink(next))
  }
  const left = list.data
    ? workUnderAll(model).filter((one) => !folders.some((now) => keyOf(now) === one.key))
    : []
  const shownOld = left.find((one) => one.key === old)
  const select = (shown: CodeFolder) => (
    <FolderSelect folders={folders} folder={shown} agents={agents} onChoose={choose} />
  )
  return (
    <div className="page code-page" data-ui-page="code">
      <h1 className="sr-only">Code</h1>
      {left.map((one) => (
        <p key={one.key} className="code-warn" role="status">
          {one.count === 1 ? 'A text' : `${one.count} texts`} you haven’t saved{' '}
          {one.count === 1 ? 'is' : 'are'} from {written(partsOfKey(one.key).root)}, which isn’t
          open here any more.{' '}
          <button
            type="button"
            className="link"
            onClick={() => setOld(old === one.key ? null : one.key)}
          >
            {old === one.key ? 'Go back' : one.count === 1 ? 'Show it' : 'Show them'}
          </button>
        </p>
      ))}
      {list.isError && list.data && (
        <LoadProblem
          className="code-warn"
          error={list.error}
          what="the list of folders"
          onRetry={() => void list.refetch()}
        />
      )}
      {shownOld ? (
        <OpenFolder
          key={shownOld.key}
          folderKey={shownOld.key}
          folder={gone(shownOld.key)}
          locked="This folder isn’t open here any more, so nothing can be saved in it. Copy what you need."
          agents={agents}
          first={null}
          select={select(gone(shownOld.key))}
        />
      ) : folder && key !== undefined ? (
        <OpenFolder
          key={asked?.key === key ? `${key} ${asked.first?.path} ${asked.first?.line}` : key}
          folderKey={key}
          folder={folder}
          locked={
            folder.root !== null && !folder.writable
              ? 'Score can’t write in this folder, so you can only read here.'
              : null
          }
          agents={agents}
          first={asked?.key === key ? asked.first : null}
          select={select(folder)}
        />
      ) : (
        <div className="code-empty">
          {list.isError ? (
            <LoadProblem
              error={list.error}
              what="the folders"
              onRetry={() => void list.refetch()}
            />
          ) : list.isPending ? (
            <p role="status">Loading the folders…</p>
          ) : folders.length === 0 ? (
            <p>No folders yet. Every agent you add brings one, and here you see its files.</p>
          ) : (
            <>
              <p>This folder isn’t there any more. Choose another one.</p>
              <ul>
                {folders.map((one) => (
                  <li key={one.ref}>
                    <button type="button" className="btn sm" onClick={() => choose(one.ref)}>
                      {written(one.name)}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  )
}

const GONE = 'This folder isn’t open here any more.'
/** A folder of which only the texts in its tabs are left. */
function gone(key: FolderKey): CodeFolder {
  const { ref, root } = partsOfKey(key)
  return {
    ...{ ref, root: null, writable: false, name: root.split('/').at(-1) || ref },
    git: { state: 'refused', reason: GONE },
    box: { state: 'off', reason: GONE },
  }
}
