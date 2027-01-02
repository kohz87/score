import fs from 'node:fs/promises'
import path from 'node:path'
import { checkRoot, WorkspaceError, type RootPolicy } from './policy.ts'
import { repositoryFrom } from './repository-above.ts'
import { WorkspaceAccess } from './workspace-access.ts'
import { WorkspaceMutations } from './workspace-mutations.ts'
import { WorkspaceReader } from './workspace-reader.ts'
import { WorkspaceSearch } from './workspace-search.ts'
import {
  MAX_TEXT_BYTES,
  MAX_UPLOAD_BYTES,
  type ReadResult,
  type TreeEntry,
  type WriteEvent,
  type WriteOptions,
} from './workspace-types.ts'

export { etagOf } from './workspace-content.ts'
export { MAX_TEXT_BYTES, MAX_UPLOAD_BYTES }
export type { WriteEvent, WriteOptions }

// File operations inside one workspace root. Rules (design 6.0 § 6.1, lead review 1-2):
// - every request resolves the root and the *parent* of the target with realpath and must stay inside the root;
// - the parent is opened as a directory fd and checked again through /proc/self/fd (Linux), so a swap between the
//   check and the use is caught; the last component is only ever opened with O_NOFOLLOW;
// - mutations require a literal path (no symlink component at all), and never touch a symlink;
// - the blocked list is applied to the requested and to the resolved path.

export class Workspace {
  private readonly reads: WorkspaceReader
  private readonly mutations: WorkspaceMutations
  /** The names of all files, and words in them. */
  readonly search: WorkspaceSearch

  private constructor(
    readonly root: string,
    forbidden: string[],
    onWrite: (event: WriteEvent) => void,
  ) {
    const access = new WorkspaceAccess(root, forbidden)
    this.reads = new WorkspaceReader(access)
    this.mutations = new WorkspaceMutations(access, onWrite)
    this.search = new WorkspaceSearch(access)
  }

  /** Opens a workspace; throws 409 `workspace_unavailable` when the root fails the root checks. */
  static async open(
    root: string,
    policy: RootPolicy,
    onWrite: (event: WriteEvent) => void = () => undefined,
  ): Promise<Workspace> {
    const checked = await checkRoot(root, policy)
    if (!checked.ok) throw new WorkspaceError(409, 'workspace_unavailable', checked.reason)
    const forbidden = new Set<string>()
    for (const folder of [...policy.forbidden, ...(policy.alsoForbidden ?? [])]) {
      forbidden.add(path.resolve(folder))
      forbidden.add(await fs.realpath(folder).catch(() => path.resolve(folder)))
    }
    return new Workspace(checked.real, [...forbidden], onWrite)
  }

  /** Whether what is written here can get into a commit: the folder, or one above it, has a repository. */
  async isInRepository(): Promise<boolean> {
    return (await repositoryFrom(this.root)) !== null
  }

  async list(input: string): Promise<TreeEntry[]> {
    return this.reads.list(input)
  }

  /** Whether this is an ordinary file that `read` would open. */
  async has(input: string): Promise<boolean> {
    return this.reads.has(input)
  }

  async isBehindLink(input: string): Promise<boolean> {
    return this.reads.isBehindLink(input)
  }

  async read(
    input: string,
    options: { download?: boolean; picture?: boolean; shown?: boolean } = {},
  ): Promise<ReadResult> {
    return this.reads.read(input, options)
  }

  async write(
    input: string,
    content: string | Buffer,
    etag: string | null,
    options: WriteOptions = {},
  ): Promise<{ etag: string; size: number }> {
    return this.mutations.write(input, content, etag, options)
  }

  async upload(input: string, bytes: Buffer): Promise<{ etag: string; size: number }> {
    return this.mutations.upload(input, bytes)
  }

  async create(input: string, kind: 'file' | 'dir'): Promise<void> {
    return this.mutations.create(input, kind)
  }

  async move(fromInput: string, toInput: string): Promise<void> {
    return this.mutations.move(fromInput, toInput)
  }

  /** `etag`: only while the file is still that one. */
  async remove(input: string, recursive: boolean, etag?: string): Promise<void> {
    return this.mutations.remove(input, recursive, etag)
  }
}
