import type { ReactNode, RefObject } from 'react'
import { PanelIcon } from '../BoldIcons.tsx'

export type RoomHeadPanel = {
  label: string
  expanded: boolean
  onOpen: () => void
  ref?: RefObject<HTMLButtonElement | null>
}

/** The head of a chat: kicker and title, then the chat picker, the agent chips, the menu and the panel button. Layout only. */
export function RoomHead({
  kicker,
  title,
  titleColor,
  badge,
  select,
  chips,
  menu,
  panel,
}: {
  kicker: ReactNode
  title: string
  titleColor?: string
  badge?: ReactNode
  select: ReactNode
  chips: ReactNode
  menu: ReactNode
  panel: RoomHeadPanel | null
}) {
  // Read apart: `panel.ref` in the markup makes the hooks lint treat every field of `panel` as a ref.
  const { ref: toggleRef, ...toggle }: Partial<RoomHeadPanel> = panel ?? {}
  return (
    <header className="bold-room-head">
      <div className="bold-room-head-main">
        <div className="bold-room-kicker">{kicker}</div>
        <div className="bold-room-title-row">
          <h1
            className="roomtitle"
            data-phone-chat-title
            tabIndex={-1}
            style={titleColor ? { color: titleColor } : undefined}
          >
            {title}
          </h1>
          {badge}
        </div>
      </div>
      {select}
      {chips}
      {menu}
      {panel && (
        <button
          type="button"
          ref={toggleRef}
          className="bold-room-panel-toggle"
          aria-expanded={toggle.expanded}
          aria-controls="bold-side-panel"
          aria-label={toggle.label}
          title={toggle.label}
          onClick={toggle.onOpen}
        >
          <PanelIcon />
        </button>
      )}
    </header>
  )
}
