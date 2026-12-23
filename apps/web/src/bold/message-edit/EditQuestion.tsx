import { useEffect, useRef, type ReactNode } from 'react'

/** A short question at the message, with its answers. The first answer is the safe one and has the focus. */
export function EditQuestion({
  text,
  onEscape,
  children,
}: {
  text: string
  onEscape: () => void
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [])
  return (
    <div
      ref={root}
      className="bold-edit-question"
      role="alertdialog"
      aria-label={text}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onEscape()
      }}
    >
      <p>{text}</p>
      <div className="bold-edit-buttons">{children}</div>
    </div>
  )
}
