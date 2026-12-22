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

function Line({ children }: { children: ReactNode }) {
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
      {children}
    </svg>
  )
}

// RT.U1-6: a flag, a bar chart and a plug.
const NEEDS = (
  <Line>
    <path d="M5 21V4" />
    <path d="M5 4h13l-2.5 4.5L18 13H5" />
  </Line>
)
const REPORTS = (
  <Line>
    <path d="M4 20h16" />
    <path d="M7 20v-7M12 20V5M17 20v-10" />
  </Line>
)
const CONNECTORS = (
  <Line>
    <path d="M9 3v5M15 3v5" />
    <path d="M6 8h12v3a6 6 0 0 1-12 0z" />
    <path d="M12 17v4" />
  </Line>
)

// Record over every View: a view without an icon fails typecheck, so no rail item can be blank.
const ICONS: Record<View, ReactNode> = {
  room: <RoomIcon size={16} />,
  tasks: <TasksIcon />,
  workflows: <WorkflowsIcon />,
  knowledge: <BookIcon size={16} />,
  screens: <ScreenIcon size={16} />,
  needs: NEEDS,
  reports: REPORTS,
  connectors: CONNECTORS,
  agents: <TeamIcon size={16} />,
  settings: <GearIcon size={16} />,
}

export function RailIcon({ view }: { view: View }) {
  return <>{ICONS[view]}</>
}
