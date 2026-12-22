import { Fragment, type RefObject } from 'react'
import type { View } from '../bold-shell-model.ts'
import { GearIcon, SearchIcon, TerminalIcon } from '../BoldIcons.tsx'
import { RAIL_ITEMS, railGroups, type RailItem } from './rail-items.ts'
import { RailIcon } from './RailIcon.tsx'

export type NavProps = {
  view: View
  badge: string | null
  needsLabel: string
  inert: boolean
  terminal: { on: boolean; toggle: () => void } | null // null: the server offers none
  searchOpen: boolean
  onSearch: () => void
  searchRef: RefObject<HTMLButtonElement | null>
  onGo: (to: string) => void
  // Added to the brief's props: the phone bar's More button needs to open and report the sheet.
  moreOpen: boolean
  onMore: () => void
}

const TOP_GROUPS = railGroups(RAIL_ITEMS.filter((item) => item.group < 4))
const BOTTOM_GROUPS = railGroups(RAIL_ITEMS.filter((item) => item.group === 4))
const PHONE_ITEMS = RAIL_ITEMS.filter((item) => item.phone)

function itemProtection(item: RailItem): 'raised' | undefined {
  return item.view === 'settings' ? 'raised' : undefined
}

function RailButton({ item, props }: { item: RailItem; props: NavProps }) {
  const on = props.view === item.view
  const needs = item.view === 'needs'
  return (
    <button
      type="button"
      className={`bold-rail-item${on ? ' on' : ''}${item.view === 'settings' ? ' gear' : ''}`}
      aria-current={on ? 'page' : undefined}
      aria-label={needs ? props.needsLabel : undefined}
      data-protected={itemProtection(item)}
      onClick={() => props.onGo(item.to)}
    >
      <span className="bold-rail-ico">
        <RailIcon view={item.view} />
      </span>
      {item.label}
      {needs && props.badge !== null && (
        <span className="bold-nav-count" data-protected="inline-flex">
          {props.badge}
        </span>
      )}
    </button>
  )
}

function TabButton({ item, props }: { item: RailItem; props: NavProps }) {
  const on = props.view === item.view
  const needs = item.view === 'needs'
  return (
    <button
      type="button"
      className={`bold-tab-item${on ? ' on' : ''}`}
      aria-current={on ? 'page' : undefined}
      aria-label={needs ? props.needsLabel : undefined}
      onClick={() => props.onGo(item.to)}
    >
      <span className="bold-rail-ico">
        <RailIcon view={item.view} />
      </span>
      {item.label}
      {needs && props.badge !== null && (
        <span className="bold-tab-count" data-protected="inline-flex">
          {props.badge}
        </span>
      )}
    </button>
  )
}

// The ref comes in on its own: reading it off the whole props object counts as a ref read during render.
function SearchButton({
  searchRef,
  open,
  onSearch,
}: {
  searchRef: NavProps['searchRef']
  open: boolean
  onSearch: () => void
}) {
  return (
    <button
      type="button"
      className="bold-rail-item"
      aria-haspopup="dialog"
      aria-expanded={open}
      title="Search (⌘K)"
      ref={searchRef}
      onClick={onSearch}
    >
      <span className="bold-rail-ico">
        <SearchIcon size={16} />
      </span>
      Search
    </button>
  )
}

export function ShellRail(props: NavProps) {
  return (
    <nav className="bold-rail" aria-label="Main" inert={props.inert}>
      <div className="bold-rail-scroll">
        <button
          type="button"
          className="word"
          aria-label="Score, go to the team room"
          onClick={() => props.onGo('/b')}
        >
          score
        </button>
        {TOP_GROUPS.map((group, index) => (
          <Fragment key={group[0]!.group}>
            {index > 0 && <div className="bold-rail-div" aria-hidden />}
            {group.map((item) => (
              <RailButton key={item.to} item={item} props={props} />
            ))}
          </Fragment>
        ))}
        <span className="bold-rail-space" />
        <SearchButton
          searchRef={props.searchRef}
          open={props.searchOpen}
          onSearch={props.onSearch}
        />
        {props.terminal && (
          <button
            type="button"
            className={`bold-rail-item bold-terminal-btn${props.terminal.on ? ' on' : ''}`}
            aria-pressed={props.terminal.on}
            title="Terminal (Ctrl+`)"
            aria-keyshortcuts="Control+` Meta+`"
            onClick={props.terminal.toggle}
          >
            <span className="bold-rail-ico">
              <TerminalIcon size={16} />
            </span>
            Terminal
          </button>
        )}
      </div>
      {BOTTOM_GROUPS.map((group) =>
        group.map((item) => <RailButton key={item.to} item={item} props={props} />),
      )}
    </nav>
  )
}

export function ShellTabBar(props: NavProps) {
  // On a phone More is where Search lives, so focus comes back to it when Search closes.
  const { searchRef } = props
  return (
    <nav className="bold-tabbar" aria-label="Main" inert={props.inert}>
      {PHONE_ITEMS.map((item) => (
        <TabButton key={item.to} item={item} props={props} />
      ))}
      <button
        type="button"
        className="bold-tab-item bold-tab-more"
        aria-haspopup="dialog"
        aria-expanded={props.moreOpen}
        data-protected="raised"
        ref={searchRef}
        onClick={props.onMore}
      >
        <span className="bold-rail-ico">
          <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </span>
        More
      </button>
      <button
        type="button"
        className={`bold-tab-settings${props.view === 'settings' ? ' on' : ''}`}
        data-protected="raised"
        aria-current={props.view === 'settings' ? 'page' : undefined}
        onClick={() => props.onGo('/b/settings')}
      >
        <span className="bold-rail-ico">
          <GearIcon size={16} />
        </span>
        Settings
      </button>
    </nav>
  )
}
