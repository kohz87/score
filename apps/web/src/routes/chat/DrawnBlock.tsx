import {
  drawnTitle,
  pageNeedsFiles,
  typedBlockLike,
  type DrawnKind,
  type TypedBlock,
} from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { SaveToFiles } from '../../bold/files/SaveToFiles.tsx'
import { CopyButton } from '../../bold/PanelFileFrame.tsx'
import { useFramed } from '../../shell/framed-paths.tsx'
import { codeFolds, lineOfHit, linesOf } from './code-fold.ts'
import { CodeBlock } from './CodeBlock.tsx'
import { DiagramError, diagramQuery } from './diagrams.ts'
import { DrawingFrame } from './DrawingFrame.tsx'
import { DrawnLabel, drawnName } from './DrawnLabel.tsx'
import { LargeDrawing } from './LargeDrawing.tsx'
import { PageFrame } from './PageFrame.tsx'
import { pages } from './page-runs.ts'
import { typedBlockQuery, typedPageUrl, type TypedPlace } from './typed-code.ts'
import { CodeFoldContext, type BlockPlace } from './use-code-fold.ts'
import { useNear } from './use-near.ts'
import { useMayRun } from './use-run.ts'
import './drawn-block.css'

const WORDS: Record<DrawnKind, string> = { page: 'Page', drawing: 'Drawing', diagram: 'Diagram' }
const so = (what: string) => `${what}, so here is its code.`
const WHY = {
  mistake: so('This diagram has a mistake'),
  large: so('This diagram is too large to draw'),
  slow: so('This diagram took too long to draw'),
  outside: so('This diagram names an address on the internet'),
  broken: so('Score couldn’t draw this diagram'),
}

/** The page in its walls. The server's text is compared first: it must be the code shown here. */
export function TypedPage({ message, block }: { message: TypedPlace; block: TypedBlock }) {
  const { messageId, agentName } = message
  const { n, language } = block
  const { data, error } = useQuery(typedBlockQuery(messageId, n))
  if (error) return <LoadProblem error={error} what="this page" />
  if (!data) return <p>Opening the page…</p>
  if (!typedBlockLike([block], { language, code: data.code }))
    return <p role="alert">This message has changed since it was shown. Reload Score to see it.</p>
  return (
    <PageFrame src={typedPageUrl(messageId, n)} title={drawnName('page', agentName, data.title)} />
  )
}

/** The line of a search result in this code, which then is shown in the place of the drawing. */
function useFound(code: string, place: BlockPlace) {
  const at = useContext(CodeFoldContext)
  const key = at !== null && place.n !== undefined ? `${at}/${place.n}` : null
  const hit = useSyncExternalStore(codeFolds.subscribe, codeFolds.hit)
  const line = useSyncExternalStore(codeFolds.subscribe, () => codeFolds.found(key))
  useEffect(() => {
    if (key === null || !hit || !key.startsWith(`${hit.messageId}/`)) return
    const found = lineOfHit(code, hit.snippet)
    if (found !== null) codeFolds.arrive(key, found, false)
  }, [code, hit, key])
  return { line, forget: () => void (key !== null && codeFolds.set(key, true)) }
}

/**
 * A page, a drawing or a diagram of a reply, drawn at once (decision 284). Its space has one height from the first line that is
 * written: what comes into it, goes wrong in it or takes its place never moves the chat.
 */
export function DrawnBlock({
  code,
  language,
  place,
  message,
  kind,
  block,
}: {
  code: string
  language: string | null
  place: BlockPlace
  message: TypedPlace
  kind: DrawnKind
  /** What the server calls it; null: the reply is still written, or what came of it can't be drawn. */
  block: TypedBlock | null
}) {
  const space = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const near = useNear(space)
  const dark = useFramed()?.look === 'dark'
  const [asked, setAsked] = useState<'code' | 'drawing' | null>(null)
  const [saving, setSaving] = useState(false)
  const [large, setLarge] = useState(false)
  const [held, setHeld] = useState(false)
  const [isBroken, setBroken] = useState(false)
  const { line, forget } = useFound(code, place)
  const { messageId, agentId, agentName, blocks } = message
  const writing = blocks === null
  const title = writing ? WORDS[kind] : drawnTitle(kind, code)
  const named = drawnName(kind, agentName, title)
  const address = block ? typedPageUrl(messageId, block.n) : ''
  const mayRun = useMayRun(address)
  const needsFiles = useMemo(
    () => kind === 'page' && !writing && pageNeedsFiles(code),
    [code, kind, writing],
  )
  const wantsCode = line !== null || asked === 'code'
  const isDiagram = kind === 'diagram' && block !== null
  const diagram = useQuery({
    ...diagramQuery(code, dark),
    enabled: isDiagram && near && !wantsCode,
  })
  // A file is read elsewhere too, mostly on white.
  const toSave = useQuery({ ...diagramQuery(code, false), enabled: isDiagram && (saving || large) })

  const failed = diagram.isFetching ? null : diagram.error
  const failure = failed && (failed instanceof DiagramError ? failed.why : 'broken')
  let why: string | null = null
  if (!writing && !block) why = so('Score can’t draw this')
  else if (!mayRun) why = so(`This ${kind} was stopped`)
  else if (isBroken) why = so('This drawing has a mistake')
  else if (failure) why = WHY[failure]
  else if (needsFiles && asked !== 'drawing') why = so('This page needs files from outside')
  const showsCode = !writing && (wantsCode || why !== null)
  /** What was stopped, took too long or misses something can be tried again; a mistake stays one. */
  const canDraw =
    why === null || !mayRun || needsFiles || failure === 'slow' || failure === 'broken'

  useEffect(() => {
    const box = scroller.current
    if (line === null || !box) return
    box.scrollTop = (box.scrollHeight * (line + 0.5)) / linesOf(code) - box.clientHeight / 2
  }, [code, line])

  function turn() {
    setHeld(true)
    if (showsCode && !mayRun) pages.again(address)
    if (showsCode && failure) void diagram.refetch()
    setAsked(showsCode ? 'drawing' : 'code')
    forget()
  }

  let view
  if (writing) view = <p className="chat-drawn-quiet">Drawing when the reply is done</p>
  else if (showsCode)
    view = (
      <>
        {why && (
          <p className="chat-drawn-why" role="status">
            {why}
          </p>
        )}
        <CodeBlock code={code} language={language} bare />
      </>
    )
  // It is in the large view now.
  else if (large) view = null
  else if (kind === 'page') view = <TypedPage message={message} block={block!} />
  else if (kind === 'drawing')
    view = (
      <DrawingFrame
        {...{ run: address, svg: code, title: named }}
        onBroken={() => setBroken(true)}
      />
    )
  else if (diagram.data && near) {
    const { svg, width, height } = diagram.data
    view = (
      <DrawingFrame
        // One in other colours is another one.
        key={String(dark)}
        {...{ run: address, svg, title: named }}
        // Whole in the width there is; a high one is moved in its space.
        style={{ width: `min(100%, ${width}px)`, aspectRatio: `${width} / ${height}` }}
      />
    )
  }
  const wait = writing ? { disabled: true, title: 'Ready when the reply is done' } : {}
  const ending = kind === 'page' ? 'html' : 'svg'
  const saved = kind === 'diagram' ? toSave.data?.svg : code
  const save =
    agentId && saved !== undefined
      ? (onClose: () => void) => (
          <SaveToFiles
            {...{ code: saved, ending, title, agentId, agentName, jobId: message.jobId, onClose }}
          />
        )
      : undefined
  const drawing =
    kind === 'drawing'
      ? { run: address, svg: code }
      : diagram.data && { run: address, svg: diagram.data.svg, size: diagram.data }
  return (
    <figure
      className="chat-code chat-drawn"
      data-kind={kind}
      data-held={held || undefined}
      data-hit={line !== null || undefined}
    >
      <figcaption className="chat-code-head">
        <DrawnLabel kind={kind} agent={agentName} title={title} />
        {/* A diagram with a mistake has no way back; its head stays as high as it was. */}
        <button type="button" {...wait} data-gone={!canDraw || undefined} onClick={turn}>
          {showsCode ? 'Drawing' : 'Code'}
        </button>
        {(writing || (block && canDraw)) && (
          <button
            type="button"
            className="chat-code-larger"
            {...(writing || (isDiagram && !diagram.data) ? { ...wait, disabled: true } : {})}
            onClick={() => {
              setHeld(true)
              if (!mayRun) pages.again(address)
              setLarge(true)
            }}
          >
            Open larger
          </button>
        )}
        {agentId && (kind !== 'diagram' || canDraw) && (
          <button
            type="button"
            {...wait}
            aria-label="Save to Files"
            aria-expanded={saving}
            onClick={() => {
              setHeld(true)
              setSaving(!saving)
            }}
          >
            Save<span className="chat-code-more"> to Files</span>
          </button>
        )}
      </figcaption>
      {saving && save?.(() => setSaving(false))}
      <div ref={space} className="chat-drawn-space" data-look={dark ? 'dark' : 'light'}>
        {showsCode && <CopyButton text={code} />}
        <div
          ref={scroller}
          className="chat-drawn-view"
          data-shows={showsCode ? 'code' : writing ? 'nothing' : kind}
          // What is larger than its space is reached by the arrow keys too.
          {...(kind === 'diagram' && !showsCode && !writing
            ? { tabIndex: 0, role: 'group', 'aria-label': named }
            : {})}
        >
          {view}
        </div>
      </div>
      {large && block && (
        <LargeDrawing
          {...{ kind, agent: agentName, title, save }}
          drawing={kind === 'page' ? undefined : drawing}
          onClose={() => setLarge(false)}
        >
          {kind === 'page' && <TypedPage message={message} block={block} />}
        </LargeDrawing>
      )}
    </figure>
  )
}
