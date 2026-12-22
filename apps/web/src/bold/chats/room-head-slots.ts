import type { ReactNode } from 'react'
import type { RoomHeadPanel } from './RoomHead.tsx'

/** What the shell hands every chat head: the chat picker (where the list is hidden) and the panel button. */
export type HeadSlots = {
  picker: ReactNode
  panel: RoomHeadPanel | null
  /** Where the list is hidden the room menu is the way to a new room. */
  newRoomInMenu?: boolean
}

export const NO_HEAD: HeadSlots = { picker: null, panel: null }
