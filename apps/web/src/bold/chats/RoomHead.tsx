import type { ReactNode, RefObject } from 'react'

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
          ref={panel.ref}
          className="bold-room-panel-toggle"
          aria-expanded={panel.expanded}
          aria-controls="bold-side-panel"
          onClick={panel.onOpen}
        >
          {panel.label}
        </button>
      )}
    </header>
  )
}
