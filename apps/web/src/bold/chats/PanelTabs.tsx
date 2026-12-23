import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import type { PanelMode } from './panel-model.ts'

export type PanelTab = 'results' | 'files' | 'activity' | 'info' | 'graph' | 'file'

export type PanelTabsProps = {
  tabs: readonly { id: PanelTab; label: string; count?: number }[]
  /** Null while the body shows something that is not one of the tabs (Elsewhere). */
  active: PanelTab | null
  onPick: (tab: PanelTab) => void
  mode: PanelMode
  /** At the phone and tablet widths the panel is a sheet: it closes instead of resizing. */
  sheet: boolean
  onMode: (mode: PanelMode) => void
  onClose: () => void
  closeRef: RefObject<HTMLButtonElement | null>
}

/** The panel's tab row: the tabs (arrow keys, Home and End), then the full-screen, hide or close control. */
export function PanelTabs({
  tabs,
  active,
  onPick,
  mode,
  sheet,
  onMode,
  onClose,
  closeRef,
}: PanelTabsProps) {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  // In a narrow panel the row scrolls: the tab that shows is never the one out of sight, also once a count arrives
  // beside it or the panel is made narrower.
  const listRef = useRef<HTMLDivElement>(null)
  const at = tabs.findIndex((tab) => tab.id === active)
  const wording = tabs.map((tab) => `${tab.label} ${tab.count ?? ''}`).join()
  useEffect(() => {
    const show = () =>
      tabRefs.current[at]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    show()
    if (!listRef.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(show)
    observer.observe(listRef.current)
    return () => observer.disconnect()
  }, [at, wording])

  function pickAt(index: number) {
    const tab = tabs[index]
    if (!tab) return
    onPick(tab.id)
    tabRefs.current[index]?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    // Alt+Left is the browser's Back, and the other two have meanings of their own.
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const last = tabs.length - 1
    switch (event.key) {
      case 'ArrowLeft':
        pickAt(index === 0 ? last : index - 1)
        break
      case 'ArrowRight':
        pickAt(index === last ? 0 : index + 1)
        break
      case 'Home':
        pickAt(0)
        break
      case 'End':
        pickAt(last)
        break
      default:
        return
    }
    event.preventDefault()
  }

  const full = mode === 'full'
  const none = tabs.every((tab) => tab.id !== active)
  return (
    <div className="bold-panel-tabs">
      {/* Only tabs belong in the list; the panel's own buttons sit beside it. */}
      <div ref={listRef} className="bold-panel-tablist" role="tablist" aria-label="Panel">
        {tabs.map((tab, index) => {
          const selected = tab.id === active
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[index] = node
              }}
              type="button"
              role="tab"
              id={`bold-panel-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls="bold-panel-body"
              // With another view in the body (Elsewhere) the first tab keeps the list reachable.
              tabIndex={selected || (none && index === 0) ? 0 : -1}
              className="bold-panel-tab"
              onClick={() => onPick(tab.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {tab.label}
              {tab.count !== undefined && ' '}
              {tab.count !== undefined && <span className="bold-panel-tab-count">{tab.count}</span>}
            </button>
          )
        })}
      </div>
      <span className="bold-panel-tools">
        {!sheet && (
          // One button for both, so focus stays on it when the mode changes.
          <button
            type="button"
            className="bold-panel-tool bold-panel-full"
            aria-label={full ? 'Back to the chat' : 'Make the panel full screen'}
            title={full ? 'Back to the chat' : 'Make the panel full screen'}
            onClick={() => onMode(full ? 'open' : 'full')}
          >
            <span aria-hidden="true">{full ? '⤡' : '⤢'}</span>
          </button>
        )}
        {!sheet && !full && (
          <button
            type="button"
            className="bold-panel-tool"
            aria-label="Hide the panel"
            title="Hide the panel"
            onClick={() => onMode('hidden')}
          >
            <span aria-hidden="true">⇥</span>
          </button>
        )}
        {sheet && (
          <button
            ref={closeRef}
            type="button"
            className="bold-panel-tool"
            aria-label="Close side panel"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
      </span>
    </div>
  )
}
