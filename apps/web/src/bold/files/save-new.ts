import { ApiError, apiFetch } from '../../data/api.ts'

// A new file in an agent's folder (RT.U1-21), by the workspace's own write path: `etag: null` makes the server refuse any
// name that is taken, so nothing is ever written over, whoever else writes there.

/** The n-th name to try: `page.html`, `page-2.html`, … */
export function numbered(name: string, n: number): string {
  if (n <= 1) return name
  const slash = name.lastIndexOf('/') + 1
  const dot = name.lastIndexOf('.')
  // A dot at the beginning is part of the name, not an ending.
  return dot > slash ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`
}

/** A file, a folder or a link has that name. */
const TAKEN: readonly string[] = ['exists', 'not_a_file', 'symlink']
const TRIES = 100

/** Resolves with the name it was saved under. `root`: the folder the person was shown. */
export async function saveNew(
  agentId: string,
  root: string,
  name: string,
  content: string,
): Promise<string> {
  for (let n = 1; ; n++) {
    const path = numbered(name, n)
    const query = `path=${encodeURIComponent(path)}&root=${encodeURIComponent(root)}`
    try {
      await apiFetch(`agents/${encodeURIComponent(agentId)}/workspace/file?${query}`, {
        method: 'PUT',
        body: JSON.stringify({ content, etag: null }),
      })
      return path
    } catch (error) {
      if (n >= TRIES || !(error instanceof ApiError) || !TAKEN.includes(error.code)) throw error
    }
  }
}
