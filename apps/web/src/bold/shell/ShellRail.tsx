import { Fragment, type RefObject } from 'react'
import type { View } from '../bold-shell-model.ts'
import { RAIL_ITEMS, railGroups, type RailItem } from './rail-items.ts'
import { RailIcon } from './RailIcon.tsx'

export type NavProps = {
  view: View
  badge: string | null
  needsLabel: string
  inert: boolean
  /** The phone bar's More: Search lives in it there, so focus comes back to it when Search closes. */
  moreRef: RefObject<HTMLButtonElement | null>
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
      </div>
      {BOTTOM_GROUPS.map((group) =>
        group.map((item) => <RailButton key={item.to} item={item} props={props} />),
      )}
    </nav>
  )
}

export function ShellTabBar(props: NavProps) {
  // Read apart: a ref read off the whole props object counts as read during render.
  const { moreRef } = props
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
        ref={moreRef}
        onClick={props.onMore}
      >
        <span className="bold-rail-ico">
          <RailIcon view="more" />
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
          <RailIcon view="settings" />
        </span>
        Settings
      </button>
    </nav>
  )
}
