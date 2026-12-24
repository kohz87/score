import type { View } from '../bold-shell-model.ts'

// RT.U1-1: the items of the icon rail (desktop) and of the phone bar's More sheet. Later tasks add lines here. What needs
// you is no page of its own (RT.U1-30): the bell (NeedsBell.tsx) opens it over any of these.
export type RailItem = {
  view: View
  label: string
  to: string
  group: 1 | 2 | 3 | 4
  phone: boolean
}

export const RAIL_ITEMS: readonly RailItem[] = [
  { view: 'home', label: 'Home', to: '/b/home', group: 1, phone: true },
  { view: 'room', label: 'Chats', to: '/b', group: 1, phone: true },
  { view: 'tasks', label: 'Tasks', to: '/b/tasks', group: 1, phone: true },
  { view: 'workflows', label: 'Workflows', to: '/b/workflows', group: 1, phone: false },
  { view: 'code', label: 'Code', to: '/b/code', group: 2, phone: false },
  { view: 'knowledge', label: 'Knowledge', to: '/b/knowledge', group: 2, phone: false },
  { view: 'boards', label: 'Boards', to: '/b/boards', group: 2, phone: false },
  { view: 'apps', label: 'Apps', to: '/b/apps', group: 2, phone: false },
  { view: 'screens', label: 'Screens', to: '/b/screens', group: 3, phone: true },
  { view: 'agents', label: 'Agents', to: '/b/agents', group: 3, phone: false },
  { view: 'reports', label: 'Reports', to: '/b/reports', group: 3, phone: false },
  { view: 'connectors', label: 'Connectors', to: '/b/connectors', group: 4, phone: false },
  { view: 'settings', label: 'Settings', to: '/b/settings', group: 4, phone: false },
]

/** The phone's bar has room for three pages: Home takes the place of Screens once there is a main agent (RT.U5-1). */
export const phoneItems = (hasMain: boolean): RailItem[] =>
  RAIL_ITEMS.filter((item) => item.phone && item.view !== (hasMain ? 'screens' : 'home'))

/** Splits items into their groups, in group order 1..4. Empty groups are left out; order inside a group is kept. */
export function railGroups(items: readonly RailItem[]): RailItem[][] {
  const groups: RailItem[][] = [[], [], [], []]
  for (const item of items) groups[item.group - 1]!.push(item)
  return groups.filter((group) => group.length > 0)
}
