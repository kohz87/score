/** The shell's widths (v2 prototype): a bottom bar at 600px and below, sheets at 900px, no list at 1180px. */
export const PHONE = '(max-width: 600px)'
export const SHEET = '(max-width: 900px)'
export const NO_LIST = '(max-width: 1180px)'

export type View =
  | 'room'
  | 'agents'
  | 'knowledge'
  | 'boards'
  | 'apps'
  | 'tasks'
  | 'workflows'
  | 'needs'
  | 'screens'
  | 'reports'
  | 'connectors'
  | 'settings'

export function viewOf(path: string): View {
  if (path.startsWith('/b/agents')) return 'agents'
  if (path.startsWith('/b/knowledge')) return 'knowledge'
  if (path.startsWith('/b/boards')) return 'boards'
  if (path.startsWith('/b/apps')) return 'apps'
  if (path.startsWith('/b/settings')) return 'settings'
  if (path.startsWith('/b/tasks')) return 'tasks'
  if (path.startsWith('/b/workflows')) return 'workflows'
  if (path.startsWith('/b/screen')) return 'screens'
  if (path.startsWith('/b/needs-you')) return 'needs'
  if (path.startsWith('/b/reports')) return 'reports'
  if (path.startsWith('/b/connectors')) return 'connectors'
  return 'room'
}
