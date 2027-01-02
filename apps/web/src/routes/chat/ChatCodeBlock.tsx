import {
  drawnBeginning,
  drawnBlock,
  typedBlockKind,
  typedBlockLike,
  type DrawnKind,
} from '@score/contract'
import { useContext, useMemo, useState } from 'react'
import { SaveToFiles } from '../../bold/files/SaveToFiles.tsx'
import { CodeBlock } from './CodeBlock.tsx'
import { DrawingFrame } from './DrawingFrame.tsx'
import { DrawnBlock, TypedPage } from './DrawnBlock.tsx'
import { drawnName } from './DrawnLabel.tsx'
import { FileLink } from './FileLink.tsx'
import { useRoomFiles } from './message-files.ts'
import { endingOf, TypedPlaceContext, type TypedPlace } from './typed-code.ts'
import type { BlockPlace } from './use-code-fold.ts'
import './typed-code.css'

type Code = { code: string; language: string | null; place: BlockPlace }

/**
 * A code block of a message. What is a whole page, drawing or diagram of a reply is drawn at once; a few lines of one can be looked at
 * in their place, and kinds of files can be saved.
 */
export function ChatCodeBlock(block: Code) {
  const message = useContext(TypedPlaceContext)
  const { code, language } = block
  const { isReply = false, blocks = null } = message ?? {}
  const found = useMemo(() => {
    const own = blocks && isReply ? typedBlockLike(blocks, { code, language }) : null
    const kind = own && drawnBlock(own)
    return own && kind ? { own, kind } : null
  }, [blocks, code, isReply, language])
  const now = found?.kind ?? (isReply && !blocks ? drawnBeginning(block) : null)
  // What began as a drawing keeps its space when nothing can be drawn in the end.
  const [begun, setBegun] = useState<DrawnKind | null>(null)
  if (now !== null && now !== begun) setBegun(now)
  const kind = now ?? begun
  if (message && kind)
    return <DrawnBlock {...{ ...block, message, kind, block: found?.own ?? null }} />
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
          <DrawingFrame
            run={`preview:${messageId}/${block.n}`}
            svg={code}
            title={drawnName('drawing', message.agentName, 'Drawing')}
          />
        ) : (
          <TypedPage message={message} block={block} />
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
