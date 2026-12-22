// RT.U1-3: the one table of moved addresses. Recipes and Repeating left Tasks for Workflows, and a run's own address
// became Workflows with `run=`. Pure: the route loader turns the answer into a redirect, and the answer never needs a
// second hop (the new addresses are not in this table).

const LIST_PATHS = [
  '/b/tasks/recipes',
  '/b/recipes',
  '/b/settings/recipes',
  '/workflows',
  '/now/flow/workflows',
] as const
const RUN_PREFIXES = ['/runs/', '/b/runs/', '/now/flow/'] as const
const WORKFLOWS = '/b/workflows'
const SCHEDULED = '/b/workflows/scheduled'
const REPEATING = '/b/tasks/repeating'

function decodeOnce(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** The address of one run, when the path is one of the run addresses with exactly one id after it. */
function runId(path: string): string | null {
  const lower = path.toLowerCase()
  for (const prefix of RUN_PREFIXES) {
    if (!lower.startsWith(prefix)) continue
    const segment = path.slice(prefix.length)
    // `/now/flow/workflows` is the list, not a run called "workflows".
    if (!segment || segment.includes('/')) return null
    if (prefix === '/now/flow/' && segment.toLowerCase() === 'workflows') return null
    return decodeOnce(segment)
  }
  return null
}

/**
 * The new address of a moved one (query and hash kept), or null when the path has not moved. The routes match any case,
 * so the old words are compared that way too; an id keeps its own case.
 */
export function movedPath(pathname: string, search: string, hash: string): string | null {
  // A trailing slash counts as absent (one slash, and never on the root).
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname

  const lower = path.toLowerCase()

  if (lower === REPEATING) return `${SCHEDULED}${search}${hash}`

  const id = runId(path)
  if (id !== null) {
    const params = new URLSearchParams(search)
    params.set('run', id)
    const query = params.toString()
    return `${WORKFLOWS}${query ? `?${query}` : ''}${hash}`
  }

  if ((LIST_PATHS as readonly string[]).includes(lower)) return `${WORKFLOWS}${search}${hash}`

  for (const base of LIST_PATHS) {
    if (!lower.startsWith(`${base}/`)) continue
    const rest = path.slice(base.length + 1)
    // One id, as it stands in the address (already encoded): `/b/tasks/recipes/a/b` has not moved.
    if (rest && !rest.includes('/')) return `${WORKFLOWS}/${rest}${search}${hash}`
    return null
  }

  return null
}
