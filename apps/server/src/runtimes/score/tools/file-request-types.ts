// What the file tools ask the program inside the sandbox, and what it answers (brief RT.R3-5). Paths are relative to the
// workspace. Hashes are SHA-256 in hex, of the file's bytes on disk.

export type FileRequest =
  /** Lines, counted from `offset`. */
  | { op: 'read'; path: string; offset: number; limit: number }
  | { op: 'search'; pattern: string; path: string }
  /** `expect`: the hash of the file read before; null: the file must not exist. */
  | { op: 'write'; path: string; text: string; expect: string | null }
  | { op: 'stat'; path: string }

export interface FileHit {
  path: string
  line: number
  text: string
}

export type FileAnswer =
  /** `bytes` is the size of the whole file, `content` the lines asked for. */
  | {
      ok: true
      op: 'read'
      firstLine: number
      lastLine: number
      bytes: number
      hash: string
      /** Its rights, as in `chmod`. */
      mode: number
      content: Buffer
    }
  /** `more`: there were more hits than are listed. */
  | { ok: true; op: 'search'; hits: FileHit[]; more: boolean }
  | { ok: true; op: 'write'; bytes: number; hash: string }
  | { ok: true; op: 'stat'; file: { bytes: number; hash: string } | null }
  | { ok: false; code: FileErrorCode }

export type FileErrorCode =
  | 'not_found'
  /** A symbolic link on the path, or a file with a second hard link. */
  | 'link'
  | 'not_a_file'
  | 'binary'
  | 'too_big'
  /** The file isn't the one that was read before. */
  | 'changed'
  /** The new text holds more `[redacted]` marks than the file. */
  | 'redacted'
  | 'denied'
  /** The program says itself that it did nothing: a full disk, say. */
  | 'failed'
