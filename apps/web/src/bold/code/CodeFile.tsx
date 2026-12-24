import type { AgentSummary, CodePresence, GitLogEntry } from '@score/contract'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Place } from '../../components/code-editor-lines.ts'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { isImagePath, isPdfPath, type Fixed } from '../../data/folder-files.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { partsOf, type Screen, type Shown } from './agent/on-screen.ts'
import { fileAddress } from './code-api.ts'
import { useComments } from './code-queries.ts'
import { nameOf, sizeOf, written } from './code-words.ts'
import { CommentForm } from './CommentForm.tsx'
import { GoToLine } from './editor/GoToLine.tsx'
import { KeyList } from './editor/KeyList.tsx'
import type { EditorActs } from './editor/SourceEditor.tsx'
import { useCodeKeys } from './editor/use-code-keys.ts'
import { FileBar } from './FileBar.tsx'
import { FileConflict } from './FileConflict.tsx'
import { LineComments } from './LineComments.tsx'
import { partsOfKey, type FolderKey, type OpenFile } from './tabs-model.ts'
import { troubleKey, type TabsSession } from './tabs-session.ts'

const SourceEditor = lazy(async () => ({
  default: (await import('./editor/SourceEditor.tsx')).SourceEditor,
}))

const WHY_FIXED: Record<Fixed, string> = {
  link: 'This file is behind a link. Score doesn’t write through links, so you can only read it here.',
  rights: 'Score can’t write in the folder of this file, so you can only read it.',
}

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
  /** What is on the screen, and the lines that are chosen. */
  shown: Shown
  screen: Screen
  /** The one who is asked in this folder. */
  asked: AgentSummary | undefined
  /** Opens the part with the agent, to write there. */
  onAsk: () => void
  /** Where in this file to go. */
  goTo: Place | null
  onPlace: (place: Place) => void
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
  shown,
  screen,
  asked,
  onAsk,
  goTo,
  onPlace,
}: CodeFileProps & { file: OpenFile & { text: string } }) {
  const { ref } = partsOfKey(folder)
  const { path, note } = file
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const [box, setBox] = useState<'line' | 'keys' | null>(null)
  const acts = useRef<EditorActs>(null)
  const why = locked ?? (file.fixed && WHY_FIXED[file.fixed])
  const choice = useSyncExternalStore(screen.subscribe, screen.get)
  const chosen = partsOf(shown, { ...choice, off: null }).lines
  const here = presence.filter((one) => one.path === path)
  const faces = here.flatMap((one) => {
    const agent = agents.find(({ id }) => id === one.agentId)
    return agent ? [{ agent, line: one.line }] : []
  })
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
  // A new question: what was changed for the last one has been seen.
  useEffect(() => screen.onSent(() => acts.current?.settle()), [screen])
  useCodeKeys({
    find: () => acts.current?.find(false),
    replace: () => acts.current?.find(true),
    line: () => setBox('line'),
    ask: onAsk,
  })
  return (
    <>
      <FileBar
        {...{ file, faces, cursor, chosen, onAsk }}
        reader={asked}
        readOnly={why !== null}
        onLine={() => setBox('line')}
        onFind={() => acts.current?.find(false)}
        onKeys={() => setBox('keys')}
        onComment={() => comment(cursor.line)}
        onSave={save}
      />
      {why !== null && <p className="code-warn">{why}</p>}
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
        who={faces[0] ? agentDisplayName(faces[0].agent) : null}
        locked={why !== null}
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
          <SourceEditor
            name={troubleKey(folder, path)}
            value={file.text}
            path={path}
            label={`Text of ${written(path)}`}
            onChange={(text) => session.type(folder, path, text)}
            onSave={() => why === null && save()}
            lines={{
              ...{ marks, goTo, readOnly: why !== null, onLine: comment },
              onCursor: (line, column) => setCursor({ line, column }),
              onChosen: (lines) => screen.choose(shown, lines),
            }}
            onGoToLine={() => setBox('line')}
            onAskLines={onAsk}
            onReady={(ready) => {
              acts.current = ready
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
            {...{ folder: ref, agents, receivers, log }}
            onLine={(line) => onPlace({ line })}
            comments={comments.data ?? []}
            error={comments.data ? null : comments.error}
            onRetry={() => void comments.refetch()}
          />
        </div>
      )}
      {box === 'line' && (
        <GoToLine
          now={cursor.line}
          lines={file.text.split('\n').length}
          onGo={(place) => {
            setBox(null)
            onPlace(place)
          }}
          onClose={() => setBox(null)}
        />
      )}
      {box === 'keys' && <KeyList onClose={() => setBox(null)} />}
    </>
  )
}
