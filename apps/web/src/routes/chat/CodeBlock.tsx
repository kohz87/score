import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { copyText } from '../../data/clipboard.ts'
import { normalizeLanguage, tokenize } from './highlight.ts'
import { useCodeFold, type BlockPlace } from './use-code-fold.ts'
import './code-fold.css'

/** Code with its language and Copy above it. Long code in a chat folds; all buttons act on the whole code. */
export function CodeBlock({
  code,
  language,
  bare = false,
  tools,
  view,
  showCode = true,
  held = false,
  place = {},
}: {
  code: string
  language: string | null
  /** Without its own head: the place around it names the file and has Copy. */
  bare?: boolean
  /** Before Copy in its head. */
  tools?: ReactNode
  /** Between the head and the code, or in the place of the code. */
  view?: ReactNode
  showCode?: boolean
  /** The person has opened something in it: the chat doesn't scroll for what changes here (follow-end.ts). */
  held?: boolean
  place?: BlockPlace
}) {
  const figure = useRef<HTMLElement>(null)
  const pre = useRef<HTMLPreElement>(null)
  const fold = useCodeFold(code, place, showCode, figure, pre)
  const codeId = useId()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      clearTimeout(timer.current)
    }
  }, [])
  async function copy() {
    // The clipboard may answer after the block has gone: then nothing is said, and no timer is left behind.
    if (!(await copyText(code)) || !here.current) return
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }
  // A Mermaid diagram needs the mermaid package (pending the lead's decision): until then the source stays readable.
  const mermaid = language?.toLowerCase() === 'mermaid'
  const label = mermaid ? 'Mermaid diagram' : (language ?? 'text')
  const highlighted = !mermaid && normalizeLanguage(language) !== null
  return (
    <figure
      ref={figure}
      className="chat-code"
      dir="ltr"
      data-plain={language === null || undefined}
      data-held={held || fold.touched || undefined}
      data-hit={fold.hit || undefined}
    >
      {!bare && (
        <figcaption className="chat-code-head">
          <span className="chat-code-label">{label}</span>
          {tools}
          <button type="button" onClick={() => void copy()} aria-label={`Copy ${label} code`}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          {copied && (
            <span className="chat-sr-only" role="status">
              Copied
            </span>
          )}
        </figcaption>
      )}
      {view}
      {showCode && (
        <pre
          ref={pre}
          id={codeId}
          tabIndex={0}
          data-folded={fold.folded ? (fold.writing ? 'end' : 'start') : undefined}
          onScroll={fold.onScroll}
        >
          <code>
            {highlighted
              ? tokenize(code, language).map((token, index) =>
                  token.type === 'plain' ? (
                    token.text
                  ) : (
                    <span key={index} className={`tok-${token.type}`}>
                      {token.text}
                    </span>
                  ),
                )
              : code}
          </code>
        </pre>
      )}
      {fold.toggle && (
        <button
          type="button"
          className="chat-code-fold"
          aria-expanded={!fold.folded}
          aria-controls={codeId}
          onClick={fold.toggle}
        >
          {!fold.folded ? (
            'Show less'
          ) : fold.writing ? (
            <>
              Writing · {fold.lines} lines<span className="chat-sr-only">, show all</span>
            </>
          ) : (
            `Show all ${fold.lines} lines`
          )}
        </button>
      )}
    </figure>
  )
}
