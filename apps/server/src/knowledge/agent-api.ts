import type { KnowledgeSearchHit } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import { redactKeys } from '../redact-keys.ts'
import { redact } from '../redact.ts'
import { isDocumentPath } from './doc-types.ts'
import { agentBody, restoreHidden, visibleTree } from './hidden-notes.ts'
import { hasNoteImages, restoreImages, withPlaceholders } from './note-images.ts'
import { isUnderMemory } from './memory/places.ts'
import { parseNotePath, parseVaultPath } from './note.ts'
import type { KnowledgeVault } from './vault.ts'

export const AGENT_WRITE_BYTES = 256 * 1024
export const AGENT_READ_BYTES = 256 * 1024
export const AGENT_LIST_ITEMS = 200
export const AGENT_WRITES_PER_HOUR = 60
const HOUR = 60 * 60 * 1000

export interface AgentListing {
  folders: string[]
  notes: { path: string; title: string; mtime: string; tags: string[] }[]
  documents: { path: string; type: string; size: number; mtime: string }[]
  truncated: boolean
}

// What the bridge's knowledge tools call (contract §11). The agent id always comes from the authenticated producer.
// Every operation checks both switches first, so turning knowledge off takes effect on the next tool call; then the right
// to the one note (rights.ts). A note an agent may not see answers everywhere as if there were none.
export class KnowledgeAgentApi {
  constructor(
    private readonly vault: KnowledgeVault,
    private readonly db: ScoreDb,
    private readonly clock: () => number = Date.now,
  ) {}

  agentEnabled(agentId: string): boolean {
    const row = this.db.read((sqlite) =>
      sqlite.prepare('SELECT enabled FROM knowledge_agent_access WHERE agent_id = ?').get(agentId),
    )
    return row === undefined ? true : z.object({ enabled: z.number() }).parse(row).enabled === 1
  }

  setAgentEnabled(agentId: string, enabled: boolean): void {
    this.db.tx((sqlite) =>
      sqlite
        .prepare(
          `INSERT INTO knowledge_agent_access (agent_id, enabled) VALUES (?, ?)
           ON CONFLICT (agent_id) DO UPDATE SET enabled = excluded.enabled`,
        )
        .run(agentId, enabled ? 1 : 0),
    )
  }

  /** Writes since local midnight, per agent. */
  usageToday(): { agentId: string; writesToday: number }[] {
    const midnight = new Date(this.clock())
    midnight.setHours(0, 0, 0, 0)
    const rows = this.db.read((sqlite) =>
      sqlite
        .prepare(
          `SELECT agent_id, COUNT(*) AS count FROM knowledge_agent_writes WHERE at >= ?
           GROUP BY agent_id ORDER BY agent_id`,
        )
        .all(midnight.getTime()),
    )
    return z
      .array(z.object({ agent_id: z.string(), count: z.number() }))
      .parse(rows)
      .map((row) => ({ agentId: row.agent_id, writesToday: row.count }))
  }

  private gate(agentId: string): void {
    if (!this.vault.agentAccess() || !this.agentEnabled(agentId))
      throw new HttpError(403, 'knowledge_off', 'Knowledge is turned off for agents.')
  }

  /** Reads and writes of a note that isn't there, or that the agent may not see. */
  private missing(rel: string): HttpError {
    const what = isDocumentPath(rel) ? 'document' : 'note'
    return new HttpError(404, 'not_found', `Couldn’t find that ${what}.`)
  }

  /** Throws unless the agent may change the note now. `gone` is the answer where it may not even know of it. */
  private mayEdit(agentId: string, rel: string, gone: () => HttpError): void {
    this.gate(agentId)
    const access = this.vault.access(rel, agentId)
    if (access === 'none') throw gone()
    if (access === 'read')
      throw new HttpError(
        403,
        'read_only',
        'Agents may only read this note. Write a new note, or ask the person to change that on the note’s page.',
      )
  }

  /** A new note under the name of a hidden one: refused without saying why. */
  private readonly taken = () =>
    new HttpError(409, 'name_unavailable', 'That name isn’t available. Choose another.')

  /** Reserves a write slot before the write (so concurrent calls can't overshoot) and returns its undo. */
  private reserve(agentId: string): () => void {
    const now = this.clock()
    const used = this.db.tx((sqlite) => {
      const count = z
        .object({ count: z.number() })
        .parse(
          sqlite
            .prepare(
              'SELECT COUNT(*) AS count FROM knowledge_agent_writes WHERE agent_id = ? AND at > ?',
            )
            .get(agentId, now - HOUR),
        ).count
      if (count >= AGENT_WRITES_PER_HOUR) {
        const oldest = z
          .object({ at: z.number() })
          .parse(
            sqlite
              .prepare(
                'SELECT MIN(at) AS at FROM knowledge_agent_writes WHERE agent_id = ? AND at > ?',
              )
              .get(agentId, now - HOUR),
          ).at
        return { retryAfterSeconds: Math.max(1, Math.ceil((oldest + HOUR - now) / 1000)) }
      }
      const id = sqlite
        .prepare('INSERT INTO knowledge_agent_writes (agent_id, at) VALUES (?, ?)')
        .run(agentId, now).lastInsertRowid
      return { id: Number(id) }
    })
    if ('retryAfterSeconds' in used)
      throw new HttpError(
        429,
        'rate_limited',
        `Too many knowledge writes: the limit is ${AGENT_WRITES_PER_HOUR} per hour. Try again in ${used.retryAfterSeconds} seconds.`,
        { retryAfterSeconds: used.retryAfterSeconds },
      )
    return () =>
      this.db.tx((sqlite) =>
        sqlite.prepare('DELETE FROM knowledge_agent_writes WHERE id = ?').run(used.id),
      )
  }

  private checkSize(text: string): void {
    if (Buffer.byteLength(text) > AGENT_WRITE_BYTES)
      throw new HttpError(
        413,
        'payload_too_large',
        `That is too large: an agent write may be at most ${AGENT_WRITE_BYTES / 1024} KB.`,
      )
  }

  /** Agents may not add images: they are large, and an agent cannot see them anyway. */
  private refuseImages(text: string): void {
    if (hasNoteImages(text))
      throw new HttpError(
        400,
        'images_not_allowed',
        'Agents cannot add embedded images to a note. Keep the [image 1: ...] placeholders as they are, or leave them out.',
      )
  }

  search(agentId: string, query: string, limit: number): { items: KnowledgeSearchHit[] } {
    this.gate(agentId)
    return { items: this.vault.search(query, Math.min(limit, 20), this.vault.hidden(agentId)) }
  }

  async read(agentId: string, path: string) {
    this.gate(agentId)
    const rel = parseVaultPath(path).join('/')
    if (this.vault.access(rel, agentId) === 'none') throw this.missing(rel)
    if (isDocumentPath(path)) {
      // An uploaded file (PDF, DOCX, ...): its extracted text, bounded like a note.
      const document = await this.vault.docs.agentRead(path)
      // Asked again: the reading may have found out that this is a file somebody moved here.
      if (this.vault.access(rel, agentId) === 'none') throw this.missing(rel)
      const cut = this.cut(document.body)
      return {
        path: document.path,
        title: document.title,
        body: cut.body,
        etag: document.etag,
        truncated: cut.truncated,
        kind: 'document' as const,
        notice: document.notice ?? (cut.truncated ? 'The text was cut at 256 KiB.' : null),
        tags: [],
        mayEdit: false,
      }
    }
    const note = await this.vault.readNote(path)
    const hidden = this.vault.hidden(agentId)
    if (hidden.isHidden(rel)) throw this.missing(rel)
    // Agents see `[image: alt, 240 KB]`, never the base64 (PLAN 6.8).
    const { body, truncated } = this.cut(agentBody(note, hidden))
    return {
      path: note.path,
      title: hidden.mask(note.title, note.path),
      body,
      etag: note.etag,
      truncated,
      kind: 'note' as const,
      notice: null,
      tags: note.tags,
      mayEdit: this.vault.access(rel, agentId) === 'edit',
    }
  }

  private cut(text: string): { body: string; truncated: boolean } {
    if (Buffer.byteLength(text) <= AGENT_READ_BYTES) return { body: text, truncated: false }
    // Keys first: the half of one that a cut leaves behind has no shape, so nothing would find it later.
    const bytes = Buffer.from(redactKeys(text)).subarray(0, AGENT_READ_BYTES)
    // On a character boundary: decoding a byte slice drops the partial trailing sequence.
    const body = new TextDecoder('utf-8').decode(bytes)
    return { body: body.replace(/�+$/, ''), truncated: true }
  }

  async list(agentId: string, folder: string | undefined): Promise<AgentListing> {
    this.gate(agentId)
    const prefix = (folder ?? '').replace(/^\/+|\/+$/g, '')
    if (prefix.split('/').some((part) => part === '..' || part === '.git'))
      throw new HttpError(400, 'bad_path', 'That folder isn’t in Knowledge.')
    const tree = visibleTree(await this.vault.tree(), this.vault.hidden(agentId))
    const inside = (path: string) =>
      prefix === '' || path === prefix || path.startsWith(`${prefix}/`)
    const folders = tree.folders.filter((path) => inside(path) && path !== prefix)
    const notes = tree.notes.filter((note) => inside(note.path))
    const documents = tree.documents.filter((document) => inside(document.path))
    const total = folders.length + notes.length + documents.length
    const keptFolders = folders.slice(0, AGENT_LIST_ITEMS)
    const keptNotes = notes.slice(0, AGENT_LIST_ITEMS - keptFolders.length)
    return {
      folders: keptFolders,
      notes: keptNotes.map(({ path, title, mtime, tags }) => ({ path, title, mtime, tags })),
      documents: documents
        .slice(0, AGENT_LIST_ITEMS - keptFolders.length - keptNotes.length)
        .map(({ path, type, size, mtime }) => ({ path, type, size, mtime })),
      truncated: total > AGENT_LIST_ITEMS,
    }
  }

  /** `assertStill` throws when the caller lost the right to write; it is asked again right before the note changes. */
  async write(
    agentId: string,
    path: string,
    body: string,
    expectedEtag: string | null,
    assertStill?: () => void,
  ) {
    this.gate(agentId)
    this.checkSize(body)
    this.refuseImages(body)
    const rel = parseNotePath(path)
    // Nobody's folder yet may be an agent's tomorrow. The same words for every place there, so they tell nothing.
    if (expectedEtag === null && isUnderMemory(rel))
      throw new HttpError(
        409,
        'name_unavailable',
        'Agents can’t make notes under Memory. Choose another folder.',
      )
    // An etag of a note that isn't there: the same conflict as for one that was removed.
    const gone =
      expectedEtag === null
        ? this.taken
        : () => new HttpError(412, 'precondition_failed', 'The note was removed.', { etag: null })
    const still = () => {
      this.mayEdit(agentId, rel, gone)
      assertStill?.()
    }
    const release = this.reserve(agentId)
    try {
      this.mayEdit(agentId, rel, gone)
      // Placeholders the agent kept stand for what it wasn't shown; it goes back in (the etag check still applies).
      const current =
        expectedEtag === null ? null : await this.vault.readNote(path).catch(() => null)
      // The agent was shown only the start of this one, so what it writes would lose the rest.
      if (
        current?.etag === expectedEtag &&
        current &&
        this.cut(agentBody(current, this.vault.hidden(agentId))).truncated
      )
        throw new HttpError(
          409,
          'too_long_to_replace',
          'This note is longer than 256 KB, so you saw only a part of it and can’t replace it. Write a new note instead.',
        )
      const text = current
        ? restoreImages(restoreHidden(redact(body), withPlaceholders(current.body)), current.body)
        : redact(body)
      const request = { body: text, etag: expectedEtag }
      return await this.vault.writeNote(path, request, { agentId }, false, still)
    } catch (error) {
      release()
      throw await this.conflict(error, path)
    }
  }

  /** Adds and removes tags; the text stays as it is, so no etag is asked for. */
  async tag(
    agentId: string,
    path: string,
    change: { add: readonly string[]; remove: readonly string[] },
    assertStill?: () => void,
  ) {
    this.gate(agentId)
    const rel = parseNotePath(path)
    const still = () => {
      this.mayEdit(agentId, rel, () => this.missing(rel))
      assertStill?.()
    }
    const release = this.reserve(agentId)
    try {
      still()
      return await this.vault.tagNote(path, change, { agentId }, still)
    } catch (error) {
      release()
      throw error
    }
  }

  async append(agentId: string, path: string, text: string) {
    this.gate(agentId)
    this.checkSize(text)
    this.refuseImages(text)
    const rel = parseNotePath(path)
    const still = () => this.mayEdit(agentId, rel, this.taken)
    const release = this.reserve(agentId)
    const addition = redact(text)
    try {
      still()
      // The vault serialises writes but not our read-then-write pair: retry when someone saved in between.
      for (let attempt = 0; ; attempt++) {
        const current = await this.vault.readNote(path).catch((error: unknown) => {
          if (error instanceof HttpError && error.status === 404) return null
          throw error
        })
        // Adding to a note that isn't there makes it.
        if (!current && isUnderMemory(rel)) throw this.missing(rel)
        const body = current
          ? `${current.body}${current.body === '' || current.body.endsWith('\n') ? '' : '\n'}${addition}`
          : addition
        try {
          return await this.vault.writeNote(
            path,
            { body, etag: current?.etag ?? null },
            { agentId },
            false,
            still,
          )
        } catch (error) {
          const raced =
            error instanceof HttpError && (error.status === 412 || error.code === 'exists')
          if (!raced || attempt >= 4) throw error
        }
      }
    } catch (error) {
      release()
      throw await this.conflict(error, path)
    }
  }

  // The vault answers 412/`exists`; the tools contract is a 409 that carries the current etag.
  private async conflict(error: unknown, path: string): Promise<unknown> {
    if (!(error instanceof HttpError)) return error
    if (error.status === 412)
      return new HttpError(
        409,
        'conflict',
        'The note changed since you read it. Read it again, then retry with the new etag.',
        error.details,
      )
    if (error.code === 'exists') {
      const current = await this.vault.readNote(path).catch(() => null)
      return new HttpError(
        409,
        'exists',
        'A note with that name already exists. Read it, then write with its etag (or use knowledge_append).',
        { etag: current?.etag ?? null },
      )
    }
    return error
  }
}
