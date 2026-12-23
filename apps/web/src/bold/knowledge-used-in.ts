import { MessageSearchResponseSchema, type MessageSearchHit } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../data/api.ts'
import { baseName } from '../routes/knowledge/knowledge-paths.ts'

/**
 * Whether a message's snippet holds a `[[link]]` to `target`. The search marks each hit with the same brackets, so a
 * written link shows as `[[[[Name]]]]` and a mere mention of the words as `[[Name]]`: only the first counts.
 */
export function snippetLinksTo(snippet: string, target: string): boolean {
  const wanted = target.trim().toLowerCase()
  for (const found of snippet.matchAll(/\[\[\[\[(.+?)\]\](?:\]\]|[|#])/g)) {
    const inner = found[1]!.replace(/\[\[|\]\]/g, '').replace(/\.md$/i, '')
    if (inner.trim().toLowerCase() === wanted) return true
  }
  return false
}

/** How a chat may link the note: by its full path, or by its name while no other note has that name. */
export function linkNames(path: string, paths: readonly string[]): string[] {
  const full = path.replace(/\.md$/i, '')
  const name = baseName(path)
  const same = paths.filter((other) => baseName(other).toLowerCase() === name.toLowerCase())
  return full !== name && same.length <= 1 ? [full, name] : [full]
}

const SHOWN = 5

/** The chat messages that link the note, one per chat, the newest first. */
export function useNoteUses(path: string, names: readonly string[]) {
  return useQuery({
    queryKey: ['knowledge-used-in', path, ...names],
    queryFn: async ({ signal }): Promise<MessageSearchHit[]> => {
      const answers = await Promise.all(
        names.map(async (name) => {
          const query = new URLSearchParams({ q: name, limit: '50' })
          const { items } = MessageSearchResponseSchema.parse(
            await apiFetch(`search/messages?${query}`, { signal }),
          )
          return items.filter((hit) => hit.jobId && snippetLinksTo(hit.snippet, name))
        }),
      )
      const newest = answers
        .flat()
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      const chats = new Set<string>()
      return newest.filter((hit) => !chats.has(hit.roomId) && chats.add(hit.roomId)).slice(0, SHOWN)
    },
    staleTime: 30_000,
    retry: false,
  })
}
