import { drawnTitle, typedBlockLike, type DrawnKind, type TypedBlock } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { SaveToFiles } from '../../bold/files/SaveToFiles.tsx'
import { CopyButton } from '../../bold/PanelFileFrame.tsx'
import { useFramed } from '../../shell/framed-paths.tsx'
import { codeFolds, lineOfHit, linesOf } from './code-fold.ts'
import { CodeBlock } from './CodeBlock.tsx'
import { DiagramError, diagramQuery, svgPicture } from './diagrams.ts'
import { FileLink } from './FileLink.tsx'
import { useRoomFiles } from './message-files.ts'
import { PageFrame, usePageMay } from './PageFrame.tsx'
import { pages } from './page-runs.ts'
import { typedBlockQuery, typedPageUrl, type TypedPlace } from './typed-code.ts'
import { CodeFoldContext, type BlockPlace } from './use-code-fold.ts'
import { useNear } from './use-near.ts'
import './drawn-block.css'

const WORDS: Record<DrawnKind, string> = { page: 'Page', drawing: 'Drawing', diagram: 'Diagram' }
const so = (what: string) => `${what}, so here is its code.`
const WHY = {
  mistake: so('This diagram has a mistake'),
  large: so('This diagram is too large to draw'),
  slow: so('This diagram took too long to draw'),
  broken: so('Score couldn’t draw this diagram'),
}

/** The page in its walls. The server's text is compared first: it must be the code shown here. */
export function TypedPage({ messageId, block }: { messageId: string; block: TypedBlock }) {
  const { n, language } = block
  const { data, error } = useQuery(typedBlockQuery(messageId, n))
  if (error) return <LoadProblem error={error} what="this page" />
  if (!data) return <p>Opening the page…</p>
  if (!typedBlockLike([block], { language, code: data.code }))
    return <p role="alert">This message has changed since it was shown. Reload Score to see it.</p>
  return <PageFrame src={typedPageUrl(messageId, n)} title={data.title} />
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
  const files = useRoomFiles()
  const space = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const near = useNear(space)
  const dark = useFramed()?.look === 'dark'
  const [asked, setAsked] = useState<'code' | 'drawing' | null>(null)
  const [saving, setSaving] = useState(false)
  const [held, setHeld] = useState(false)
  const [isBroken, setBroken] = useState(false)
  const { line, forget } = useFound(code, place)
  const { messageId, agentId, blocks } = message
  const writing = blocks === null
  const title = writing ? WORDS[kind] : drawnTitle(kind, code)
  const address = block ? typedPageUrl(messageId, block.n) : ''
  const pageMay = usePageMay(address)
  const wantsCode = line !== null || asked === 'code'
  const isDiagram = kind === 'diagram' && block !== null
  const diagram = useQuery({
    ...diagramQuery(code, dark),
    enabled: isDiagram && near && !wantsCode,
  })
  // A file is read elsewhere too, mostly on white.
  const toSave = useQuery({ ...diagramQuery(code, false), enabled: isDiagram && saving })

  let why: string | null = null
  if (!writing && !block) why = so('Score can’t draw this')
  else if (kind === 'page' && !pageMay) why = so('This page was stopped')
  else if (isBroken) why = so('This drawing has a mistake')
  else if (diagram.error)
    why = WHY[diagram.error instanceof DiagramError ? diagram.error.why : 'broken']
  const showsCode = !writing && (wantsCode || why !== null)
  /** What was stopped or couldn't be had can be tried again; a mistake stays one. */
  const canDraw = why === null || (block !== null && kind === 'page')

  useEffect(() => {
    const box = scroller.current
    if (line === null || !box) return
    box.scrollTop = (box.scrollHeight * (line + 0.5)) / linesOf(code) - box.clientHeight / 2
  }, [code, line])

  function turn() {
    setHeld(true)
    if (showsCode && !pageMay) pages.again(address)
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
  else if (kind === 'page') view = <TypedPage messageId={messageId} block={block!} />
  else if (kind === 'drawing')
    view = near && (
      // As a picture an SVG runs no script and fetches nothing.
      <img src={svgPicture(code)} alt={title} onError={() => setBroken(true)} />
    )
  else if (diagram.data && near)
    view = (
      <img
        src={svgPicture(diagram.data.svg)}
        alt={title}
        style={{
          width: diagram.data.width,
          minWidth: `${Math.round(diagram.data.width * 0.55)}px`,
        }}
      />
    )
  const wait = writing ? { disabled: true, title: 'Ready when the reply is done' } : {}
  const ending = kind === 'page' ? 'html' : 'svg'
  const saved = kind === 'diagram' ? toSave.data?.svg : code
  return (
    <figure
      className="chat-code chat-drawn"
      data-kind={kind}
      data-held={held || undefined}
      data-hit={line !== null || undefined}
    >
      <figcaption className="chat-code-head">
        <span className="chat-code-label" title={title}>
          {title}
        </span>
        {/* A diagram with a mistake has no way back; its head stays as high as it was. */}
        <button type="button" {...wait} data-gone={!canDraw || undefined} onClick={turn}>
          {showsCode ? 'Drawing' : 'Code'}
        </button>
        {(writing || (block && canDraw)) &&
          files &&
          (block ? (
            <FileLink
              row={`chip:typed:${messageId}/${block.n}`}
              className="chat-code-larger"
              addressFrom={(search) => files.typedLink(messageId, block.n, search)}
            >
              Open larger
            </FileLink>
          ) : (
            <button type="button" {...wait}>
              Open larger
            </button>
          ))}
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
      {saving && agentId && saved !== undefined && (
        <SaveToFiles
          {...{ code: saved, ending, title, agentId, jobId: message.jobId }}
          agentName={message.agentName}
          onClose={() => setSaving(false)}
        />
      )}
      <div ref={space} className="chat-drawn-space" data-look={dark ? 'dark' : 'light'}>
        {showsCode && <CopyButton text={code} />}
        <div
          ref={scroller}
          className="chat-drawn-view"
          data-shows={showsCode ? 'code' : writing ? 'nothing' : kind}
          // What is larger than its space is reached by the arrow keys too.
          {...(kind === 'diagram' && !showsCode && !writing
            ? { tabIndex: 0, role: 'group', 'aria-label': title }
            : {})}
        >
          {view}
        </div>
      </div>
    </figure>
  )
}
