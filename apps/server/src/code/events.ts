import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FolderRef } from '@score/contract'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import type { CodeFolders } from './folders.ts'

// A change of Code's rows and its events, in one transaction. An event holds an id and a ref, and is sent for each ref of the
// folder.

export interface CodeFolderId {
  /** How the person reached it. */
  ref: FolderRef
  /** `OpenFiles.key` */
  key: string
}

/** The folder's own ref and every other one of it. When the team can't be read, those known so far have to do. */
export const refsOf = async (
  folders: Pick<CodeFolders, 'sameFolder'>,
  { ref, key }: CodeFolderId,
): Promise<FolderRef[]> => [
  ...new Set([ref, ...(await folders.sameFolder(key).catch((): FolderRef[] => []))]),
]

type CodeEvent = Extract<
  DomainEventDraft,
  { type: 'code.command.updated' | 'code.ask.updated' | 'line-comment.upserted' }
>
export const codeEvents = (
  type: CodeEvent['type'],
  id: string,
  refs: Iterable<FolderRef>,
): CodeEvent[] => [...refs].map((folder) => ({ type, data: { id, folder } }))

/** What `apply` throws is thrown here, and then nothing of it is stored. */
export async function storeCode(
  ingest: Pick<Ingest, 'submit'>,
  apply: (sqlite: DatabaseSync) => DomainEventDraft[],
): Promise<void> {
  await ingest.submit({
    source: 'code',
    identity: randomUUID(),
    apply: ({ sqlite }) => apply(sqlite),
  })
}

/**
 * After a start: what was closed is stored and told by its own ref at once, before anything new begins. To know the other refs
 * may take a while, for Hermes can be asked for them.
 */
export async function tellOtherRefs(
  ingest: Pick<Ingest, 'submit'>,
  folders: Pick<CodeFolders, 'sameFolder'>,
  told: { event: CodeEvent; key: string }[],
): Promise<void> {
  const more: CodeEvent[] = []
  for (const { event, key } of told) {
    const { id, folder } = event.data
    const refs = await refsOf(folders, { ref: folder, key })
    more.push(
      ...codeEvents(
        event.type,
        id,
        refs.filter((ref) => ref !== folder),
      ),
    )
  }
  if (more.length > 0) await storeCode(ingest, () => more)
}
