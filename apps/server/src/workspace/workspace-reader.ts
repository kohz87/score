import { constants as C } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseRelativePath, WorkspaceError } from './policy.ts'
import { WorkspaceAccess } from './workspace-access.ts'
import {
  assertNotHidden,
  decodeText,
  etagOf,
  isBlockedEntry,
  isPictureName,
  isShownName,
  RAW_TYPES,
} from './workspace-content.ts'
import { mapFsError, readBytes } from './workspace-fs.ts'
import {
  MAX_RAW_BYTES,
  MAX_TEXT_BYTES,
  MAX_UPLOAD_BYTES,
  type ReadResult,
  type TreeEntry,
} from './workspace-types.ts'

export class WorkspaceReader {
  constructor(private readonly access: WorkspaceAccess) {}

  async list(input: string): Promise<TreeEntry[]> {
    const segments = parseRelativePath(input)
    const real = await this.access.resolveForRead(segments, 'list')
    const dir = await this.access.acquireDir(real)
    try {
      const names = await fs.readdir(dir.base)
      const entries: TreeEntry[] = []
      for (const name of names) {
        if (isBlockedEntry(name)) continue
        const st = await fs.lstat(`${dir.base}/${name}`).catch(() => null)
        if (!st) continue
        const kind = st.isSymbolicLink()
          ? 'symlink'
          : st.isDirectory()
            ? 'dir'
            : st.isFile()
              ? 'file'
              : null
        if (!kind) continue
        entries.push({
          name,
          kind,
          size: kind === 'dir' ? 0 : st.size,
          mtime: st.mtime.toISOString(),
          hidden: name.startsWith('.'),
        })
      }
      entries.sort(
        (a, b) =>
          Number(b.kind === 'dir') - Number(a.kind === 'dir') || a.name.localeCompare(b.name),
      )
      return entries
    } finally {
      await dir.close()
    }
  }

  async has(input: string): Promise<boolean> {
    try {
      const segments = parseRelativePath(input)
      if (segments.length === 0) return false
      return (await fs.lstat(await this.access.resolveForRead(segments, 'read'))).isFile()
    } catch {
      return false
    }
  }

  /** Whether the file, or a folder on the way to it, is a link. One that isn't there is none; in doubt it is one. */
  async isBehindLink(input: string): Promise<boolean> {
    let at = this.access.root
    for (const segment of parseRelativePath(input)) {
      at = path.join(at, segment)
      try {
        if ((await fs.lstat(at)).isSymbolicLink()) return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT'
      }
    }
    return false
  }

  /**
   * `picture`: for a chat, which draws it by itself. Then nothing hidden is read, asked for or behind a link, and no other file.
   * `shown`: the same, and a drawing or a page may be read too.
   */
  async read(
    input: string,
    options: { download?: boolean; picture?: boolean; shown?: boolean } = {},
  ): Promise<ReadResult> {
    const segments = parseRelativePath(input)
    if (segments.length === 0) throw new WorkspaceError(400, 'bad_path', 'That path is a folder.')
    const isDrawn = options.picture === true || options.shown === true
    if (isDrawn) assertNotHidden(segments)
    const real = await this.access.resolveForRead(segments, 'read')
    if (isDrawn) {
      assertNotHidden(path.relative(this.access.root, real).split(path.sep))
      if (!(options.shown ? isShownName(real) : isPictureName(real)))
        throw new WorkspaceError(415, 'not_a_picture', 'That file isn’t a picture.')
    }
    const name = path.basename(real)
    const dir = await this.access.acquireDir(path.dirname(real))
    try {
      const file = `${dir.base}/${name}`
      const lst = await fs.lstat(file).catch((error: unknown) => {
        throw mapFsError(error)
      })
      // The resolved path has no symlink in it; one appearing now is a race.
      if (lst.isSymbolicLink())
        throw new WorkspaceError(409, 'changed', 'The file changed while it was being read.')
      if (!lst.isFile()) throw new WorkspaceError(400, 'not_a_file', 'That path isn’t a file.')
      const ext = path.extname(name).toLowerCase()
      const raw = RAW_TYPES[ext]
      const limit = options.download ? MAX_UPLOAD_BYTES : raw ? MAX_RAW_BYTES : MAX_TEXT_BYTES
      if (lst.size > limit) {
        if (options.download)
          throw new WorkspaceError(
            413,
            'payload_too_large',
            'The file is too large to download here.',
          )
        return { kind: 'binary', size: lst.size, reason: 'too_large' }
      }
      const bytes = await readBytes(file, limit)
      if (options.download) return { kind: 'download', bytes, name, mode: lst.mode & 0o777 }
      if (raw && raw.magic(bytes))
        return { kind: 'raw', contentType: raw.type, bytes, etag: etagOf(bytes) }
      const text = decodeText(bytes)
      if (text === null) return { kind: 'binary', size: bytes.length, reason: 'binary' }
      return {
        kind: 'text',
        content: text,
        etag: etagOf(bytes),
        size: bytes.length,
        mtime: lst.mtime.toISOString(),
        fixed:
          real !== path.join(this.access.root, ...segments)
            ? 'link'
            : await fs.access(dir.base, C.W_OK | C.X_OK).then(
                () => null,
                () => 'rights',
              ),
      }
    } finally {
      await dir.close()
    }
  }
}
