import { KNOWLEDGE_TAGS_MAX, KnowledgeTagInputSchema } from '@score/contract'
import { z } from 'zod'
import { assertMayWrite } from './rights.ts'
import { assertMayWriteNote, reachedBy } from './stranger-words.ts'
import type { OwnTool } from './types.ts'

// Offered only with a knowledge base (handlers/index.ts), so `knowledge` is there when one of these runs.

const search: OwnTool<{ query: string; limit?: number | undefined }> = {
  name: 'knowledge.search',
  writes: false,
  description:
    'Search the shared Knowledge in Score: Markdown notes and the text of uploaded documents (PDF, DOCX, CSV, JSON, HTML). Hits say whether they are a note or a document. Write #tag to find notes by their tags only.',
  input: {
    query: z.string().min(1).max(500),
    limit: z.int().min(1).max(20).optional(),
  },
  run: ({ agentId }, { query, limit }, { knowledge }) =>
    knowledge!.search(agentId, query, limit ?? 10),
}

const read: OwnTool<{ path: string }> = {
  name: 'knowledge.read',
  writes: false,
  description:
    'Read one note from Score’s Knowledge by path. Returns its etag, needed to update it, its tags, and mayEdit: whether you may change it. A link to a note you can’t see reads [[hidden note 3]] (the note’s 3rd link). Embedded images appear as numbered placeholders like [image 2: alt, 69 B] (the note’s 2nd image). For an uploaded document (e.g. .pdf, .docx, .csv) it returns the extracted text, read-only, with a notice when the text is missing or was cut.',
  input: { path: z.string().min(1).max(1024) },
  run: ({ agentId }, { path }, { knowledge }) => knowledge!.read(agentId, path),
}

const write: OwnTool<{ path: string; body: string; expectedEtag?: string | null | undefined }> = {
  name: 'knowledge.write',
  writes: true,
  description:
    'Create or replace a note in Score’s Knowledge. Pass expectedEtag from knowledge.read to replace a note, or null to create a new one. Copy each [image 2: alt, 69 B] placeholder exactly as you read it, number included, to keep that image; delete one to remove its image; you can’t add images. Copy each [[hidden note 3]] the same way to keep that link. The reply’s history field says whether the save reached history: committed or unchanged, not_versioned (the folder is Git-ignored: no earlier version), failed or git_unavailable (saved, history not updated).',
  input: {
    path: z.string().min(1).max(1024),
    body: z.string().max(256 * 1024),
    expectedEtag: z.string().min(1).max(200).nullable().optional(),
  },
  run: (caller, { path, body, expectedEtag }, { db, knowledge }) =>
    knowledge!.write(caller.agentId, path, body, expectedEtag ?? null, () =>
      db.tx((sqlite) => {
        assertMayWrite(sqlite, caller)
        assertMayWriteNote(sqlite, reachedBy(caller), path)
      }),
    ),
}

const tag: OwnTool<{
  path: string
  add?: string[] | undefined
  remove?: string[] | undefined
}> = {
  name: 'knowledge.tag',
  writes: true,
  description:
    'Add tags to a note in Score’s Knowledge, or remove some; its text stays as it is, so no etag is needed. A tag is lower case without spaces, for example design or project/score. The reply lists the note’s tags. Uploaded documents have no tags.',
  input: {
    path: z.string().min(1).max(1024),
    add: z.array(KnowledgeTagInputSchema).max(KNOWLEDGE_TAGS_MAX).optional(),
    remove: z.array(KnowledgeTagInputSchema).max(KNOWLEDGE_TAGS_MAX).optional(),
  },
  run: (caller, { path, add, remove }, { db, knowledge }) =>
    knowledge!.tag(caller.agentId, path, { add: add ?? [], remove: remove ?? [] }, () =>
      db.tx((sqlite) => {
        assertMayWrite(sqlite, caller)
        assertMayWriteNote(sqlite, reachedBy(caller), path)
      }),
    ),
}

export const KNOWLEDGE_TOOLS: readonly OwnTool[] = [search, read, write, tag]
