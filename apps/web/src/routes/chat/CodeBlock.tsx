import { useEffect, useRef, useState, type ReactNode } from 'react'
import { copyText } from '../../data/clipboard.ts'
import { normalizeLanguage, tokenize } from './highlight.ts'

/** Code with its language and Copy above it. */
export function CodeBlock({
  code,
  language,
  bare = false,
  tools,
  view,
  showCode = true,
  held = false,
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
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    if (!(await copyText(code))) return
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
      className="chat-code"
      dir="ltr"
      data-plain={language === null || undefined}
      data-held={held || undefined}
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
        <pre tabIndex={0}>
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
    </figure>
  )
}
