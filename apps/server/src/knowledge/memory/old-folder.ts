import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseNote } from '../note.ts'

// `Memory/<agent>/<year>/<month>/` as Score 3 filled it: summaries of chats, and a list of them that it made itself.

/** The list of a month. It says nothing that the agent could use. */
export const isOldList = (rel: string, raw: string): boolean =>
  /\/\d{4}\/\d{2}\/index\.md$/.test(rel) && raw.includes('\nScore writes this list. ')

function isSummary(raw: string, agentId: string): boolean {
  const { frontmatter } = parseNote(raw)
  return frontmatter['source'] === 'compaction' && frontmatter['agent'] === agentId
}

/** Whether nothing is in this folder but what Score wrote for the agent. What can't be read counts as something else. */
export function holdsOnlySummaries(abs: string, agentId: string): boolean {
  try {
    return readdirSync(abs, { withFileTypes: true }).every((entry) => {
      const child = path.join(abs, entry.name)
      if (entry.name.startsWith('.')) return entry.isFile()
      if (entry.isDirectory()) return holdsOnlySummaries(child, agentId)
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) return false
      const raw = readFileSync(child, 'utf8')
      return isOldList(child, raw) || isSummary(raw, agentId)
    })
  } catch {
    return false
  }
}
