import { useEffect, useRef, useState, type ReactNode } from 'react'
import { copyText } from '../data/clipboard.ts'

/** An open file in the panel: its bar (name, tools), the file itself, and a quiet line under it. */
export function PanelFileFrame({
  name,
  tag,
  tools,
  foot,
  children,
}: {
  name: string
  tag?: ReactNode
  tools?: ReactNode
  foot?: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <header className="bold-file-bar">
        <div className="bold-file-title">
          <h2>{name}</h2>
          {tag}
        </div>
        {tools && <div className="bold-file-tools">{tools}</div>}
      </header>
      <div className="bold-file-scroll">{children}</div>
      {foot && <footer className="bold-file-foot">{foot}</footer>}
    </>
  )
}

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    if (!(await copyText(text))) return
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }
  return (
    <>
      <button type="button" className="btn sm" onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy'}
      </button>
      {copied && (
        <span className="bold-sr-only" role="status">
          Copied
        </span>
      )}
    </>
  )
}
