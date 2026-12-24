import { z } from 'zod'

// Contract §12: what a tag is, for the server, the page and the agents' tools alike. A tag lives in the note's own
// frontmatter (`tags`), as a list or as one text, the way Obsidian writes them; other programs keep reading them.

export const KNOWLEDGE_TAG_MAX = 64
/** The most tags one request adds or takes away. */
export const KNOWLEDGE_TAGS_MAX = 50

/**
 * The one form of a tag: lower case, letters and digits of any language, `-`, `_` and `/` (a tag inside a tag). Spaces
 * and every other sign become one `-`; a leading `#` goes. Null when no letter or digit is left, or it is too long.
 */
export function knowledgeTag(input: string): string | null {
  const tag = input
    .normalize('NFC')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}_/-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/-*\/[-/]*/g, '/')
    // A mark that joins the letter before it can't stand first.
    .replace(/^[^\p{L}\p{N}_]+/u, '')
    .replace(/[-/]+$/, '')
  if (!/[\p{L}\p{N}]/u.test(tag)) return null
  return [...tag].length > KNOWLEDGE_TAG_MAX ? null : tag
}

/** One value of a `tags` list as text: YAML reads `2024` as a number and `2024-05-01` as a date. */
export function tagText(value: unknown): string | null {
  if (typeof value === 'string') return value.replace(/T00:00:00\.000Z$/, '')
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : null
}

/** What stands in a `tags` value, as written: the items of a list, or the words of one text (`a, b` or `a b`). */
export function rawTags(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const text = tagText(value)
  return text === null ? [] : text.split(/[\s,]+/).filter((part) => part !== '')
}

/** The tags of a note from its frontmatter: each once, in the order written. */
export function tagsOfFrontmatter(frontmatter: Record<string, unknown>): string[] {
  const tags = rawTags(frontmatter.tags).flatMap((item) => {
    const text = tagText(item)
    return (text === null ? null : knowledgeTag(text)) ?? []
  })
  return [...new Set(tags)]
}

/** A tag as somebody typed it; becomes the one form, or is refused. */
export const KnowledgeTagInputSchema = z
  .string()
  .max(200)
  .transform((value, context) => {
    const tag = knowledgeTag(value)
    if (tag !== null) return tag
    context.addIssue({
      code: 'custom',
      message: `A tag needs a letter or a digit, and at most ${KNOWLEDGE_TAG_MAX} characters`,
    })
    return z.NEVER
  })
/** **H** `POST /api/knowledge/tags`: changes only the `tags` of the note as it is now, so newer text stays. */
export const KnowledgeTagsRequestSchema = z.object({
  path: z.string().min(1).max(1024),
  add: z.array(KnowledgeTagInputSchema).max(KNOWLEDGE_TAGS_MAX).default([]),
  remove: z.array(KnowledgeTagInputSchema).max(KNOWLEDGE_TAGS_MAX).default([]),
})
export type KnowledgeTagsRequest = z.input<typeof KnowledgeTagsRequestSchema>

/**
 * What agents may do with one note or file: read and change it, only read it, or not see it, not even its name. For a
 * file `edit` means the same as `read`: agents never change files.
 */
export const KnowledgeAccessSchema = z.enum(['edit', 'read', 'none'])
export type KnowledgeAccess = z.infer<typeof KnowledgeAccessSchema>
/** **H** `PUT /api/knowledge/access`; the answer says the same back. */
export const KnowledgeAccessRequestSchema = z.object({
  path: z.string().min(1).max(1024),
  access: KnowledgeAccessSchema,
})
export type KnowledgeAccessRequest = z.infer<typeof KnowledgeAccessRequestSchema>
