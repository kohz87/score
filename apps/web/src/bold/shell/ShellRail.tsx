import { ScoreMark } from '../../components/ScoreMark.tsx'
import { Fragment, type RefObject } from 'react'
import type { View } from '../bold-shell-model.ts'
import { NeedsBell, type BellProps } from './NeedsBell.tsx'
import { phoneItems, RAIL_ITEMS, railGroups, type RailItem } from './rail-items.ts'
import { RailIcon } from './RailIcon.tsx'

export type NavProps = BellProps & {
  view: View
  inert: boolean
  /** There is a main agent, so Home is one of the phone bar's pages. */
  hasMain: boolean
  /** The phone bar's More: Search lives in it there, so focus comes back to it when Search closes. */
  moreRef: RefObject<HTMLButtonElement | null>
  onGo: (to: string) => void
  // Added to the brief's props: the phone bar's More button needs to open and report the sheet.
  moreOpen: boolean
  onMore: () => void
}

const TOP_GROUPS = railGroups(RAIL_ITEMS.filter((item) => item.group < 4))
const BOTTOM_GROUPS = railGroups(RAIL_ITEMS.filter((item) => item.group === 4))

function itemProtection(item: RailItem): 'raised' | undefined {
  return item.view === 'settings' ? 'raised' : undefined
}

function RailButton({ item, props }: { item: RailItem; props: NavProps }) {
  const on = props.view === item.view
  return (
    <button
      type="button"
      className={`bold-rail-item${on ? ' on' : ''}${item.view === 'settings' ? ' gear' : ''}`}
      aria-current={on ? 'page' : undefined}
      data-protected={itemProtection(item)}
      onClick={() => props.onGo(item.to)}
    >
      <span className="bold-rail-ico">
        <RailIcon view={item.view} />
      </span>
      {item.label}
    </button>
  )
}

function TabButton({ item, props }: { item: RailItem; props: NavProps }) {
  const on = props.view === item.view
  return (
    <button
      type="button"
      className={`bold-tab-item${on ? ' on' : ''}`}
      aria-current={on ? 'page' : undefined}
      onClick={() => props.onGo(item.to)}
    >
      <span className="bold-rail-ico">
        <RailIcon view={item.view} />
      </span>
      {item.label}
    </button>
  )
}

export function ShellRail(props: NavProps) {
  return (
    <nav className="bold-rail" aria-label="Main" inert={props.inert}>
      <button
        type="button"
        className="word"
        aria-label="Score, go to the team room"
        onClick={() => props.onGo('/b')}
      >
        <ScoreMark size={30} />
      </button>
      {/* Above the part that scrolls: always in reach, however short the window. */}
      <NeedsBell place="rail" props={props} />
      <div className="bold-rail-scroll">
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
      {phoneItems(props.hasMain).map((item) => (
        <Fragment key={item.to}>
          <TabButton item={item} props={props} />
          {item.view === 'tasks' && <NeedsBell place="tab" props={props} />}
        </Fragment>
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
