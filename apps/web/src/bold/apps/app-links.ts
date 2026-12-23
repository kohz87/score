/** The grid of apps, one app, or its settings (RT.U3-7). The routes themselves come with RT.U3-8. */
export function appsLink(id?: string, view?: 'settings'): string {
  if (id === undefined) return '/b/apps'
  return `/b/apps/${encodeURIComponent(id)}${view ? `?view=${view}` : ''}`
}
