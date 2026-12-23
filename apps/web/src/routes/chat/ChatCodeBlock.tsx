import { typedBlockKind, typedBlockLike, type TypedBlock } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useContext, useState } from 'react'
import { SaveToFiles } from '../../bold/files/SaveToFiles.tsx'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { CodeBlock } from './CodeBlock.tsx'
import { FileLink } from './FileLink.tsx'
import { useRoomFiles } from './message-files.ts'
import {
  endingOf,
  typedBlockQuery,
  typedPageUrl,
  TypedPlaceContext,
  type TypedPlace,
} from './typed-code.ts'
import type { BlockPlace } from './use-code-fold.ts'
import './typed-code.css'

type Code = { code: string; language: string | null; place: BlockPlace }

/** A code block of a message: a page or a drawing can be looked at in its place, and kinds of files can be saved. */
export function ChatCodeBlock(block: Code) {
  const message = useContext(TypedPlaceContext)
  const offers = typedBlockKind(block.language) !== null || endingOf(block.language) !== null
  return message && offers ? <TypedCode {...block} message={message} /> : <CodeBlock {...block} />
}

function TypedCode({ code, language, place, message }: Code & { message: TypedPlace }) {
  const files = useRoomFiles()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  // Once touched, for as long as it is drawn: closing it moves the chat no more than opening it did.
  const [held, setHeld] = useState(false)
  const kind = typedBlockKind(language)
  const ending = endingOf(language)
  const { messageId, agentId, blocks } = message
  const writing = blocks === null
  // A block the server would count differently isn't offered at all: better no page than the wrong one.
  const block = kind && blocks ? typedBlockLike(blocks, { code, language }) : null
  const wait = writing ? { disabled: true, title: 'Ready when the reply is done' } : {}
  const change = (run: () => void) => () => {
    setHeld(true)
    run()
  }

  let view = null
  if (open && block)
    view = (
      <div className="chat-typed-view" data-kind={kind}>
        {kind === 'drawing' ? (
          // As a picture an SVG runs no script and fetches nothing.
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(code.toWellFormed())}`}
            alt="Drawing"
          />
        ) : (
          <TypedPage messageId={messageId} block={block} />
        )}
      </div>
    )
  return (
    <CodeBlock
      code={code}
      language={language}
      held={held}
      place={place}
      view={
        <>
          {saving && ending && agentId && (
            <SaveToFiles
              {...{ code, ending, agentId, jobId: message.jobId, agentName: message.agentName }}
              onClose={() => setSaving(false)}
            />
          )}
          {view}
        </>
      }
      showCode={view === null}
      tools={
        <>
          {kind && (writing || block) && (
            <button type="button" {...wait} onClick={change(() => setOpen(!open))}>
              {open ? 'Code' : 'Preview'}
            </button>
          )}
          {open && block && files && (
            <FileLink
              row={`chip:typed:${messageId}/${block.n}`}
              className="chat-code-larger"
              addressFrom={(search) => files.typedLink(messageId, block.n, search)}
            >
              Open larger
            </FileLink>
          )}
          {ending && agentId && (
            <button
              type="button"
              {...wait}
              aria-label="Save to Files"
              aria-expanded={saving}
              onClick={change(() => setSaving(!saving))}
            >
              Save<span className="chat-code-more"> to Files</span>
            </button>
          )}
        </>
      }
    />
  )
}

/** The page in a frame that reaches nothing. The server's text is compared first: it must be the code shown here. */
function TypedPage({ messageId, block }: { messageId: string; block: TypedBlock }) {
  const { n, language } = block
  const { data, error } = useQuery(typedBlockQuery(messageId, n))
  if (error) return <LoadProblem error={error} what="this page" />
  if (!data) return <p role="status">Opening the page…</p>
  if (!typedBlockLike([block], { language, code: data.code }))
    return <p role="alert">This message has changed since it was shown. Reload Score to see it.</p>
  return (
    // An origin of its own: its scripts run, and reach neither Score nor the network (http/page-view.ts).
    <iframe
      title={data.title}
      src={typedPageUrl(messageId, n)}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
    />
  )
}
