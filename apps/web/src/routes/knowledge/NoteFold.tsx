import { useId, type ReactNode } from 'react'

/** A card of the right column that shows only its title until it is opened. */
export function NoteFold({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: string
  count?: number
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="kn-panel kn-fold" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          onClick={onToggle}
        >
          <span>{title}</span>
          {count !== undefined && <span className="kn-fold-count">{count}</span>}
          <span className="kn-fold-mark" aria-hidden="true" />
        </button>
      </h3>
      {open && <div id={`${id}-body`}>{children}</div>}
    </section>
  )
}
