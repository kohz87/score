import type { AgentSummary, CodePresence, GitLogEntry } from '@score/contract'
import { lazy, Suspense, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { isImagePath, isPdfPath } from '../../data/folder-files.ts'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { boldOneToOneLink } from '../bold-links.ts'
import { fileAddress } from './code-api.ts'
import { draftAbout } from './code-links.ts'
import { useComments } from './code-queries.ts'
import { nameOf, sizeOf, written } from './code-words.ts'
import { CommentForm } from './CommentForm.tsx'
import { FileConflict } from './FileConflict.tsx'
import { LineComments } from './LineComments.tsx'
import { canSave, isUnsaved, partsOfKey, type FolderKey, type OpenFile } from './tabs-model.ts'
import type { TabsSession } from './tabs-session.ts'

const CodeEditor = lazy(async () => ({
  default: (await import('../../components/CodeEditor.tsx')).CodeEditor,
}))

export interface CodeFileProps {
  folder: FolderKey
  file: OpenFile
  trouble: unknown
  session: TabsSession
  agents: readonly AgentSummary[]
  /** Those that work in this folder. */
  receivers: readonly AgentSummary[]
  presence: CodePresence['agents']
  log: readonly GitLogEntry[]
  /** Why nothing can be saved here now; null when it can. */
  locked: string | null
  goTo: { line: number } | null
  onLine: (line: number) => void
}

/** One open file: who is in it, its text, and the comments on its lines. */
export function CodeFile(props: CodeFileProps) {
  const { folder, file, trouble, session } = props
  const again = () => session.look(folder, file.path)
  const problem = trouble !== undefined && (
    <LoadProblem className="code-note" error={trouble} what="this file" onRetry={again} />
  )
  if (file.text !== null) return <TextFile {...props} file={{ ...file, text: file.text }} />
  if (file.other) return <OtherFile {...props} other={file.other} />
  if (file.disk?.gone)
    return <p className="code-note">This file is no longer there. You can close its tab.</p>
  return (
    problem || (
      <p className="code-note" role="status">
        Loading…
      </p>
    )
  )
}

function OtherFile({
  folder,
  file,
  other,
}: CodeFileProps & { other: NonNullable<OpenFile['other']> }) {
  const { path } = file
  const { version = '' } = other
  const [broken, setBroken] = useState<string | null>(null)
  const picture = isImagePath(path) && broken !== version
  const size = other.size > 0 ? ` (${sizeOf(other.size)})` : ''
  return (
    <div className="code-other">
      {picture ? (
        <img
          src={`${fileAddress(folder, path)}&v=${encodeURIComponent(version)}`}
          alt={nameOf(path)}
          onError={() => setBroken(version)}
        />
      ) : (
        <p>
          {isPdfPath(path)
            ? 'Score doesn’t show PDF files. Download it to read it.'
            : other.reason === 'too_large'
              ? `This file is too large to open here${size}.`
              : `Score can’t show this kind of file${size}. Download it to open it in another program.`}
        </p>
      )}
      <a className="btn sm" href={fileAddress(folder, path, true)} download={nameOf(path)}>
        Download
      </a>
    </div>
  )
}

function TextFile({
  folder,
  file,
  trouble,
  session,
  agents,
  receivers,
  presence,
  log,
  locked,
  goTo,
  onLine,
}: CodeFileProps & { file: OpenFile & { text: string } }) {
  const navigate = useNavigate()
  const { ref } = partsOfKey(folder)
  const { path, note } = file
  const [cursor, setCursor] = useState(1)
  const [asking, setAsking] = useState<'busy' | 'failed' | null>(null)
  const here = presence.filter((one) => one.path === path)
  const faces = here.flatMap((one) => {
    const agent = agents.find(({ id }) => id === one.agentId)
    return agent ? [{ agent, line: one.line }] : []
  })
  const reader = faces[0]?.agent ?? receivers[0]
  const comments = useComments(ref, path, true)
  const marks = useMemo(() => {
    const at = new Map<number, number>()
    for (const { line, place, answerTo, resolvedAt } of comments.data ?? [])
      if (place !== 'gone' && answerTo === null && resolvedAt === null)
        at.set(line, (at.get(line) ?? 0) + 1)
    return new Map(
      [...at].map(([line, count]) => [line, count === 1 ? '1 comment' : `${count} comments`]),
    )
  }, [comments.data])
  const save = () => void session.save(folder, path)
  // A comment begun on another line keeps its words.
  const comment = (line: number) => session.note(folder, path, { line, text: note?.text ?? '' })
  async function ask() {
    if (!reader || asking === 'busy') return
    setAsking('busy')
    try {
      await draftAbout(reader.id, path)
      void navigate(boldOneToOneLink(reader.id))
    } catch {
      setAsking('failed')
    }
  }
  return (
    <>
      <div className="code-bar">
        {faces.map(({ agent, line }) => (
          <span key={agent.id} className="code-here">
            <AgentGlyph agent={agent} size="xs" bare decorative />
            <span>
              <b style={{ color: agentNameColor(agent) }}>{agentDisplayName(agent)}</b> is in this
              file
            </span>
            {line !== null && <span className="code-quiet">line {line}</span>}
          </span>
        ))}
        <span className="code-state" role="status">
          {file.saving ? 'Saving…' : isUnsaved(file) ? 'Not saved' : ''}
        </span>
        <span className="code-gap" />
        <button type="button" className="code-pill" onClick={() => comment(cursor)}>
          Comment on line {cursor}
        </button>
        {reader && (
          <button
            type="button"
            className="code-pill"
            disabled={asking === 'busy'}
            onClick={() => void ask()}
          >
            Ask {agentDisplayName(reader)} about this file
          </button>
        )}
        {isUnsaved(file) && (
          <button
            type="button"
            className="code-pill"
            data-first=""
            disabled={!canSave(file) || locked !== null}
            onClick={save}
          >
            Save
          </button>
        )}
      </div>
      {asking === 'failed' && (
        <p className="code-warn" role="alert">
          The chat couldn’t be opened. Try again.
        </p>
      )}
      {locked !== null && <p className="code-warn">{locked}</p>}
      {file.problem && (
        <p className="code-warn" role="alert">
          {file.problem}
        </p>
      )}
      {trouble !== undefined && (
        <LoadProblem
          className="code-warn"
          error={trouble}
          what="the newest version of this file"
          onRetry={() => session.look(folder, path)}
        />
      )}
      <FileConflict
        key={file.disk?.etag}
        file={file}
        who={reader && faces.length > 0 ? agentDisplayName(reader) : null}
        locked={locked !== null}
        onKeepMine={() => void session.keepMine(folder, path)}
        onTakeTheirs={() => session.takeTheirs(folder, path)}
      />
      <div className="code-editor">
        <Suspense
          fallback={
            <p className="code-note" role="status">
              Loading…
            </p>
          }
        >
          <CodeEditor
            value={file.text}
            path={path}
            label={`Text of ${written(path)}`}
            onChange={(text) => session.type(folder, path, text)}
            onSave={() => locked === null && save()}
            lines={{
              ...{ marks, goTo, readOnly: locked !== null },
              onLine: comment,
              onCursor: setCursor,
            }}
          />
        </Suspense>
      </div>
      {(note !== null || comments.error !== null || (comments.data?.length ?? 0) > 0) && (
        <div className="code-under">
          {note !== null && (
            <CommentForm {...{ folder, session, receivers }} file={{ ...file, note }} />
          )}
          <LineComments
            {...{ folder: ref, agents, receivers, log, onLine }}
            comments={comments.data ?? []}
            error={comments.data ? null : comments.error}
            onRetry={() => void comments.refetch()}
          />
        </div>
      )}
    </>
  )
}
