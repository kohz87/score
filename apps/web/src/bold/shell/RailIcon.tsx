import type { ReactNode } from 'react'
import type { View } from '../bold-shell-model.ts'

// RT.U1-16: the prototype's icons (core.js NAV: ◧ ▦ ⟲ ⌥ ▤ ◫ ◰ ▣ ◎ $ ⧉ ⚙), redrawn as shapes so that no font changes them.
// This is the only file that draws them: the rail, the phone's bar, More, and every page that repeats one. All stand in
// the prototype's 20×18 box, measured from its page; a square mark is 12.24px with a 0.9px line.

/** The bell stands for what needs you; the prototype has a page and a flag there (owner, 2026-12-23). */
export type IconName = View | 'bell' | 'more'

const THIN = 0.9
const BOLD = 1.31
const frame = <rect x="4.33" y="5.18" width="11.34" height="11.34" strokeWidth={THIN} />
// Where the prototype's ▦ and ▤ rule their square into five.
const rows = [7.45, 9.72, 11.98, 14.25].map((y) => `M4.33 ${y}H15.67`).join('')
const columns = [6.6, 8.87, 11.13, 13.4].map((x) => `M${x} 5.18V16.52`).join('')

// A Record over every name: a view without an icon fails typecheck, so no rail item can be blank.
const ICONS: Record<IconName, ReactNode> = {
  home: (
    <path
      d="M4.1 9.3 10 3.9l5.9 5.4M5.7 8.2v7.6h8.6V8.2M8.6 15.8v-4.2h2.8v4.2"
      strokeWidth={THIN}
      strokeLinejoin="round"
    />
  ),
  room: (
    <>
      {frame}
      <path d="M4 5h6v11.7H4z" fill="currentColor" stroke="none" />
    </>
  ),
  tasks: (
    <>
      {frame}
      <path d={rows + columns} strokeWidth={THIN} />
    </>
  ),
  workflows: (
    <>
      <path d="M7.28 9.6V9.3a4.19 4.19 0 1 1 1.23 2.96" strokeWidth={BOLD} />
      <path d="M4.37 7.58 7.33 10.54l2.95-2.96" strokeWidth={BOLD} strokeLinejoin="bevel" />
    </>
  ),
  bell: (
    <>
      <path
        d="M10 2.9c2.5 0 4.1 1.8 4.1 4.3 0 2.9.7 4.3 1.8 5.5H4.1c1.1-1.2 1.8-2.6 1.8-5.5 0-2.5 1.6-4.3 4.1-4.3z"
        strokeWidth={BOLD}
        strokeLinejoin="round"
      />
      <path d="M8.4 14.9a1.7 1.7 0 0 0 3.2 0" strokeWidth={BOLD} strokeLinecap="round" />
      <path d="M10 1.6v1.3" strokeWidth={BOLD} strokeLinecap="round" />
    </>
  ),
  code: <path d="M2 6.48h5.13l5.71 7.88H18M12.5 6.48H18" strokeWidth={BOLD} />,
  knowledge: (
    <>
      {frame}
      <path d={rows} strokeWidth={THIN} />
    </>
  ),
  boards: (
    <>
      {frame}
      <path d="M10 5.18v11.34" strokeWidth={THIN} />
    </>
  ),
  apps: (
    <>
      {frame}
      <path d="M10 5.18v5.67H4.33" strokeWidth={THIN} />
    </>
  ),
  screens: (
    <>
      {frame}
      <path d="M6.03 6.88h7.94v7.94H6.03z" fill="currentColor" stroke="none" />
    </>
  ),
  agents: (
    <>
      <circle cx="10" cy="10.88" r="5.65" strokeWidth={THIN} />
      <circle cx="10" cy="10.88" r="2.28" strokeWidth={THIN} />
    </>
  ),
  reports: (
    <>
      <path
        d="M13.44 6.24c-.2-1.5-1.5-2.41-3.34-2.41-1.9 0-3.16 1.05-3.16 2.57 0 1.5 1.16 2.15 3.16 2.66 2.2.54 3.53 1.24 3.53 2.74 0 1.7-1.43 2.7-3.53 2.7-2 0-3.3-.9-3.38-2.57"
        strokeWidth="1.42"
      />
      <path d="M10.1 1.62v15.06" strokeWidth={THIN} />
    </>
  ),
  connectors: <path d="M5.57 5.31h7.35v7.28H5.57zM7.51 7.24h7.35v7.29H7.51z" strokeWidth={THIN} />,
  settings: (
    <g transform="translate(10 9.29)">
      <circle r="3.97" strokeWidth="1.06" />
      <g fill="currentColor" stroke="none">
        <circle r="1.22" />
        {Array.from({ length: 10 }, (_, index) => (
          <path
            key={index}
            d="M-.95-4.3-.69-5.9Q0-6 .69-5.9L.95-4.3z"
            transform={`rotate(${index * 36})`}
          />
        ))}
      </g>
    </g>
  ),
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="4.7" cy="9" r="1.05" />
      <circle cx="10" cy="9" r="1.05" />
      <circle cx="15.3" cy="9" r="1.05" />
    </g>
  ),
}

/** `size` is the icon's height; the box is 20 wide for 18 high. */
export function RailIcon({ view, size = 18 }: { view: IconName; size?: number }) {
  return (
    <svg
      width={(size * 10) / 9}
      height={size}
      viewBox="0 0 20 18"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      {ICONS[view]}
    </svg>
  )
}
