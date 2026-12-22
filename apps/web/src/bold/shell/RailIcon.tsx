import type { ReactNode } from 'react'
import type { View } from '../bold-shell-model.ts'
import { BookIcon, GearIcon, RoomIcon, ScreenIcon, TeamIcon } from '../BoldIcons.tsx'

// The Tasks icon is new in RT.U1-1 (a 2×2 grid); the others come from BoldIcons.tsx.
function TasksIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  )
}

// The loop arrow (RT.U1-3).
function WorkflowsIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 9" />
      <path d="M20 4v5h-5" />
      <path d="M20 12a8 8 0 0 1-13.7 5.6L4 15" />
      <path d="M4 20v-5h5" />
    </svg>
  )
}

// Record over every View: a view without an icon fails typecheck, so no rail item can be blank.
const ICONS: Record<View, ReactNode> = {
  room: <RoomIcon size={16} />,
  tasks: <TasksIcon />,
  workflows: <WorkflowsIcon />,
  knowledge: <BookIcon size={16} />,
  screens: <ScreenIcon size={16} />,
  agents: <TeamIcon size={16} />,
  settings: <GearIcon size={16} />,
}

export function RailIcon({ view }: { view: View }) {
  return <>{ICONS[view]}</>
}
